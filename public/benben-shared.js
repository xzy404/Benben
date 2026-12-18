(function (global) {
  var api = global.HydroBenben || (global.HydroBenben = {});

  api.domainPrefix = function () {
    var match = /^\/d\/[^/]+(?=\/|$)/.exec(global.location.pathname);
    return match ? match[0] : '';
  };

  api.postForm = function (url, data) {
    var body = Object.keys(data).map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(data[key]);
    }).join('&');
    return global.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body,
    }).then(function (response) {
      return response.json();
    }).then(function (result) {
      return !!result.ok;
    }).catch(function () {
      return false;
    });
  };
})(window);
