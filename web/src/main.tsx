// A phone that scans the lab's QR code gets a small page of its own; everything
// else gets the dashboard. Splitting here keeps React and the charts off the phone.
if (/^\/phone(\/|$)/.test(location.pathname)) {
  void import("./live/phone.ts").then((m) => m.start(document.getElementById("root")!));
} else {
  void import("./dashboard");
}
export {};
