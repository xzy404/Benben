/**
 * hydro-benben — Hydro 犇犇（洛谷风格动态）
 *
 * 数据模型：
 *   benben           一条犇犇：{ _id, owner, content, replys[], nReply, createAt, updateAt }
 *   benben.follow    关注关系：{ uid, follow_uid, createAt }（唯一索引 uid+follow_uid）
 *
 * 路由（全部返回 JSON，前端 fetch 调用）：
 *   GET  /benben/list?type=all|follow|mine&limit=&before=   列表（HTML 片段）
 *   GET  /benben/user?uid=                                  某用户最近 10 条（HTML 片段）
 *   POST /benben/create  { content }
 *   POST /benben/delete  { id }
 *   POST /benben/reply   { id, content }
 *   POST /benben/follow  { uid }
 *   POST /benben/unfollow{ uid }
 *
 * 模板：
 *   templates/partials/homepage/benben.html    首页板块（需在 homepage 配置中加 benben: 10）
 *   templates/partials/user_detail/benben.html 个人主页 tab（自动挂载，无需配置）
 *   templates/partials/benben/list.html        列表片段
 *   templates/partials/benben/user.html        个人主页列表片段（含关注按钮）
 */
import {
    Context, ForbiddenError, Handler, MessageModel, PRIV, UserModel, db, nanoid,
} from 'hydrooj';

const coll = db.collection('benben');
const followColl = db.collection('benben.follow');

const MAX_CONTENT = 500;

async function getUdict(domainId: string, uids: number[]) {
    const unique = [...new Set(uids.filter((i) => i > 0))];
    if (!unique.length) return {};
    return UserModel.getList(domainId, unique);
}

/** 是否系统管理员（超级管理员或可管理系统设置的账号） */
function isAdmin(user: any) {
    return user.hasPriv(PRIV.PRIV_SUPERADMIN) || user.hasPriv(PRIV.PRIV_EDIT_SYSTEM);
}

/**
 * 当前请求所属的域。
 * 框架的 base layer 会把解析好的 domainId 注入 args，Handler.domain 是同一个域文档；
 * 优先用后者，避免被 query 里的 domainId 覆盖。根域（含 /d/system）解析为 'system'。
 */
function curDomainId(handler: any): string {
    return (handler.domain && handler.domain._id) || (handler.args && handler.args.domainId) || 'system';
}

async function queryList(filter: Record<string, any>, limit: number, before: number) {
    if (before) filter.createAt = { $lt: new Date(before) };
    return coll.find(filter).sort({ createAt: -1 }).limit(limit).toArray();
}

async function buildUdict(domainId: string, docs: any[]) {
    const uids: number[] = [];
    docs.forEach((d) => {
        uids.push(d.owner);
        (d.replys || []).forEach((r: any) => uids.push(r.owner));
    });
    return getUdict(domainId, [...uids, ...collectAtUids(docs)]);
}

/** 按等级返回用户名颜色（与 hydro-lv 插件配色一致） */
function lvColor(level: number): string {
    if (level === 1) return '#3498db';
    if (level >= 2 && level <= 4) return '#52c41a';
    if (level >= 5 && level <= 7) return '#f39c11';
    if (level >= 8) return '#fe4c61';
    return '#bfbfbf';
}

/**
 * 转成纯 JSON 安全的最小映射（uname/avatar + 等级颜色 + 徽章）。
 * User 对象含 BigInt 字段（权限位），直接 JSON.stringify 会抛
 * "Do not know how to serialize a BigInt"，所以前端头像字典必须用这个。
 */
function buildUdictJson(udict: any) {
    const map: Record<string, any> = {};
    for (const uid in udict) {
        const u = udict[uid];
        if (!u) continue;
        const lv = u.level || 0;
        const badgeParts = String(u.badge || '').split('#');
        map[uid] = {
            uname: u.uname || '',
            avatar: u.avatar || '',
            level: lv,
            color: lvColor(lv),
            badge: badgeParts[0] || '',
            badgeBg: badgeParts[1] ? `#${badgeParts[1]}` : '',
            badgeColor: badgeParts[2] ? `#${badgeParts[2]}` : '',
        };
    }
    return map;
}

/** 收集内容中被 @ 到的 uid（用于补全头像字典） */
function collectAtUids(docs: any[]): number[] {
    const uids: number[] = [];
    for (const d of docs) {
        String(d.content || '').replace(/@\[\]\(\/user\/(\d+)\)/g, (m, uid) => {
            uids.push(parseInt(uid, 10));
            return '';
        });
    }
    return [...new Set(uids)].filter((u) => u > 0);
}

/**
 * 把 Hydro 的 at 语法 @[](/user/{uid}) 替换为带占位符的 markdown 链接：
 *   [§AT{uid}§@用户名](/user/{uid})
 * 前端 JS 会把 §AT{uid}§ 占位符替换成 20x20 头像，实现"头像 + @用户名"。
 */
function atify(docs: any[], udict: any) {
    for (const d of docs) {
        if (d.content) {
            d.content = String(d.content).replace(/@\[\]\(\/user\/(\d+)\)/g, (m, uid) => {
                const u = udict[+uid];
                const uname = u && u.uname ? u.uname : uid;
                return `[§AT${uid}§@${uname}](/user/${uid})`;
            });
        }
    }
}

/** 从内容中提取被 @ 的 uid 列表 */
function extractAtUids(content: string): number[] {
    const uids: number[] = [];
    String(content).replace(/@\[\]\(\/user\/(\d+)\)/g, (m, uid) => {
        uids.push(parseInt(uid, 10));
        return '';
    });
    return [...new Set(uids)].filter((u) => u > 0);
}

/** 发布犇犇后给被 @ 的用户发站内信（由 Hydro 系统号 1 发送，避免与回复者混淆） */
async function notifyAted(ctx: any, content: string, fromUid: number, domainId: string) {
    const atUids = extractAtUids(content).filter((u) => u !== fromUid);
    if (!atUids.length) return;
    const udoc = await UserModel.getById(domainId, fromUid);
    const uname = (udoc && udoc.uname) || '用户';
    await MessageModel.send(1, atUids, `用户 ${uname} 在犇犇中提到了你。`);
}

class BenbenListHandler extends Handler {
    async get() {
        this.response.addHeader('Cache-Control', 'no-cache');
        const domainId = curDomainId(this);
        const type = String(this.args.type || 'all');
        const limit = Math.min(parseInt(String(this.args.limit), 10) || 20, 50);
        const before = parseInt(String(this.args.before), 10) || 0;
        const uid = this.user._id;
        let filter: Record<string, any> = { domainId };
        if (type === 'mine') filter.owner = uid;
        else if (type === 'follow') {
            const follows = await followColl.find({ uid }).toArray();
            const fids = follows.map((f) => f.follow_uid);
            if (!fids.length) {
                this.response.body = { docs: [], udict: {}, type };
                this.response.template = 'partials/benben/list.html';
                return;
            }
            filter.owner = { $in: fids };
        }
        const docs = await queryList(filter, limit, before);
        const udict = await buildUdict(domainId, docs);
        atify(docs, udict);
        this.response.body = {
            docs, udict, type,
            isSU: isAdmin(this.user),
            udictJson: buildUdictJson(udict),
        };
        this.response.template = 'partials/benben/list.html';
    }
}

class BenbenUserHandler extends Handler {
    async get() {
        this.response.addHeader('Cache-Control', 'no-cache');
        const domainId = curDomainId(this);
        const target = parseInt(String(this.args.uid), 10) || 0;
        if (!target) throw new ForbiddenError('无效的用户');
        const docs = await coll.find({ domainId, owner: target }).sort({ createAt: -1 }).limit(10).toArray();
        const udict = await buildUdict(domainId, docs);
        atify(docs, udict);
        const uid = this.user._id;
        let followed = false;
        let isMutual = false;
        if (uid && uid !== target) {
            const [f, m] = await Promise.all([
                followColl.findOne({ uid, follow_uid: target }),
                followColl.countDocuments({ uid: target, follow_uid: uid }),
            ]);
            followed = !!f;
            isMutual = followed && m > 0;
        }
        const [followCount, followerCount] = await Promise.all([
            followColl.countDocuments({ uid: target }),
            followColl.countDocuments({ follow_uid: target }),
        ]);
        this.response.body = {
            docs, udict, target, followed, isMutual,
            followCount, followerCount,
            isSelf: uid === target, uid,
            isSU: isAdmin(this.user),
            udictJson: buildUdictJson(udict),
            showFollow: true,
        };
        this.response.template = 'partials/benben/user.html';
    }
}

class BenbenStatsHandler extends Handler {
    async get() {
        this.response.addHeader('Cache-Control', 'no-cache');
        const target = parseInt(String(this.args.uid), 10) || 0;
        if (!target) throw new ForbiddenError('无效的用户');
        const uid = this.user._id;
        let followed = false;
        let isMutual = false;
        if (uid && uid !== target) {
            const [f, m] = await Promise.all([
                followColl.findOne({ uid, follow_uid: target }),
                followColl.countDocuments({ uid: target, follow_uid: uid }),
            ]);
            followed = !!f;
            isMutual = followed && m > 0;
        }
        const [followCount, followerCount] = await Promise.all([
            followColl.countDocuments({ uid: target }),
            followColl.countDocuments({ follow_uid: target }),
        ]);
        this.response.body = {
            followCount, followerCount, followed, isMutual,
            isSelf: uid === target,
        };
    }
}

class BenbenRelationHandler extends Handler {
    async get() {
        this.response.addHeader('Cache-Control', 'no-cache');
        const domainId = curDomainId(this);
        const target = parseInt(String(this.args.uid), 10) || 0;
        const type = String(this.args.type || 'follows');
        if (!target) throw new ForbiddenError('无效的用户');
        if (type !== 'follows' && type !== 'fans') throw new ForbiddenError('无效的类型');
        const cond = type === 'fans' ? { follow_uid: target } : { uid: target };
        const rows = await followColl.find(cond).sort({ createAt: -1 }).limit(100).toArray();
        const uids = rows.map((r) => (type === 'fans' ? r.uid : r.follow_uid));
        const udict = await getUdict(domainId, [...uids, target]);
        const me = this.user._id;
        const followState: Record<number, boolean> = {};
        const mutualState: Record<number, boolean> = {};
        const followCount: Record<number, number> = {};
        const followerCount: Record<number, number> = {};
        if (uids.length) {
            const [mine, reverse, followingAgg, followerAgg] = await Promise.all([
                me ? followColl.find({ uid: me, follow_uid: { $in: uids } }).toArray() : Promise.resolve([]),
                me ? followColl.find({ uid: { $in: uids }, follow_uid: me }).toArray() : Promise.resolve([]),
                followColl.aggregate([{ $match: { uid: { $in: uids } } }, { $group: { _id: '$uid', c: { $sum: 1 } } }]).toArray(),
                followColl.aggregate([{ $match: { follow_uid: { $in: uids } } }, { $group: { _id: '$follow_uid', c: { $sum: 1 } } }]).toArray(),
            ]);
            mine.forEach((f) => { followState[f.follow_uid] = true; });
            reverse.forEach((f) => { mutualState[f.uid] = true; });
            followingAgg.forEach((r) => { followCount[r._id] = r.c; });
            followerAgg.forEach((r) => { followerCount[r._id] = r.c; });
        }
        const list = rows.map((r) => {
            const uid = type === 'fans' ? r.uid : r.follow_uid;
            const udoc = udict[uid];
            const raw = (udoc && udoc.bio ? String(udoc.bio).replace(/[#*_>]/g, '').trim() : '');
            const followed = !!followState[uid];
            const mutual = followed && !!mutualState[uid];
            let btnText = '关注';
            if (followed && mutual) btnText = '互相关注';
            else if (followed) btnText = '已关注';
            return {
                uid,
                bio: raw.length > 50 ? `${raw.slice(0, 50)}…` : raw,
                followed, mutual, btnText,
            };
        });
        this.response.body = {
            list, udict, me, followState, mutualState, type, followCount, followerCount,
            udictJson: buildUdictJson(udict),
        };
        this.response.template = 'partials/benben/follow_list.html';
    }
}

class BenbenCreateHandler extends Handler {
    async post() {
        if (!this.user._id) throw new ForbiddenError('请先登录');
        const content = String(this.args.content || '').trim();
        if (!content) throw new ForbiddenError('内容不能为空');
        if (content.length > MAX_CONTENT) throw new ForbiddenError(`内容过长（最多 ${MAX_CONTENT} 字）`);
        const time = new Date();
        const domainId = curDomainId(this);
        await coll.insertOne({
            _id: nanoid(),
            owner: this.user._id,
            content,
            domainId,
            replys: [],
            nReply: 0,
            createAt: time,
            updateAt: time,
        });
        await notifyAted(this, content, this.user._id, domainId);
        this.response.body = { ok: 1 };
    }
}

class BenbenDeleteHandler extends Handler {
    async post() {
        if (!this.user._id) throw new ForbiddenError('请先登录');
        const id = String(this.args.id || '');
        const doc = await coll.findOne({ _id: id, domainId: curDomainId(this) });
        if (!doc) throw new ForbiddenError('犇犇不存在');
        if (doc.owner !== this.user._id && !isAdmin(this.user)) {
            throw new ForbiddenError('你不能删除这条犇犇');
        }
        await coll.deleteOne({ _id: id });
        this.response.body = { ok: 1 };
    }
}

class BenbenReplyHandler extends Handler {
    async post() {
        if (!this.user._id) throw new ForbiddenError('请先登录');
        const content = String(this.args.content || '').trim();
        if (!content) throw new ForbiddenError('回复内容不能为空');
        const id = String(this.args.id || '');
        const time = new Date();
        const res = await coll.updateOne(
            { _id: id, domainId: curDomainId(this) },
            {
                $push: { replys: { owner: this.user._id, content, createAt: time } },
                $inc: { nReply: 1 },
                $set: { updateAt: time },
            },
        );
        if (!res.matchedCount) throw new ForbiddenError('犇犇不存在');
        this.response.body = { ok: 1 };
    }
}

class BenbenFollowHandler extends Handler {
    async post() {
        if (!this.user._id) throw new ForbiddenError('请先登录');
        const target = parseInt(String(this.args.uid), 10) || 0;
        if (!target || target === this.user._id) throw new ForbiddenError('无效的目标用户');
        await followColl.updateOne(
            { uid: this.user._id, follow_uid: target },
            { $set: { createAt: new Date() } },
            { upsert: true },
        );
        this.response.body = { ok: 1 };
    }
}

class BenbenUnfollowHandler extends Handler {
    async post() {
        if (!this.user._id) throw new ForbiddenError('请先登录');
        const target = parseInt(String(this.args.uid), 10) || 0;
        await followColl.deleteOne({ uid: this.user._id, follow_uid: target });
        this.response.body = { ok: 1 };
    }
}

export async function apply(ctx: Context) {
    ctx.Route('benben_list', '/benben/list', BenbenListHandler);
    ctx.Route('benben_user', '/benben/user', BenbenUserHandler);
    ctx.Route('benben_stats', '/benben/stats', BenbenStatsHandler);
    ctx.Route('benben_relation', '/benben/relations', BenbenRelationHandler);
    ctx.Route('benben_create', '/benben/create', BenbenCreateHandler);
    ctx.Route('benben_delete', '/benben/delete', BenbenDeleteHandler);
    ctx.Route('benben_reply', '/benben/reply', BenbenReplyHandler);
    ctx.Route('benben_follow', '/benben/follow', BenbenFollowHandler);
    ctx.Route('benben_unfollow', '/benben/unfollow', BenbenUnfollowHandler);
    await db.ensureIndexes(coll, { name: 'domain_time', key: { domainId: 1, createAt: -1 } });
    await db.ensureIndexes(coll, { name: 'domain_owner_time', key: { domainId: 1, owner: 1, createAt: -1 } });
    await db.ensureIndexes(coll, { name: 'owner_time', key: { owner: 1, createAt: -1 } });
    await db.ensureIndexes(coll, { name: 'time', key: { createAt: -1 } });
    await db.ensureIndexes(followColl, { name: 'uid_follow', key: { uid: 1, follow_uid: 1 }, unique: true });
    await db.ensureIndexes(followColl, { name: 'follow_uid', key: { follow_uid: 1 } });
    /* 历史数据（无 domainId）视为主域（system）内容 */
    await coll.updateMany({ domainId: { $exists: false } }, { $set: { domainId: 'system' } });
}
