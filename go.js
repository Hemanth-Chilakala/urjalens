/* Where the app runs today. To move it, change this one line. */
var APP = "https://urjalens-516836776248.asia-south1.run.app";
(function () {
  var path = location.pathname.replace(/^\/urjalens(?=\/|$)/, "").replace(/index\.html$/, "").replace(/\/+$/, "") || "/";
  var to = APP + path + location.search + location.hash;
  document.getElementById("open").href = to;
  location.replace(to);
})();
