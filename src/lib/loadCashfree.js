// Loads Cashfree's JS SDK (v3) from its CDN once, and starts it in the mode the server reported
// ("sandbox" or "production"). The CSP allows https://sdk.cashfree.com for exactly this script.
const SDK_URL = "https://sdk.cashfree.com/js/v3/cashfree.js";
let loading;
const instances = {};
let warmed = false;

function sdkScript() {
  if (typeof window !== "undefined" && window.Cashfree) return Promise.resolve(window.Cashfree);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      if (typeof window !== "undefined" && window.Cashfree) return resolve(window.Cashfree);
      const script = document.createElement("script");
      script.src = SDK_URL;
      script.async = true;
      script.onload = () => (window.Cashfree ? resolve(window.Cashfree) : reject(new Error("Cashfree checkout didn't load.")));
      script.onerror = () => {
        loading = undefined;
        reject(new Error("Couldn't reach Cashfree. Check your connection and try again."));
      };
      document.body.appendChild(script);
    });
  }
  return loading;
}

const sdkMode = (mode) => (mode === "production" ? "production" : "sandbox");

export function loadCashfree(mode) {
  const key = sdkMode(mode);
  return sdkScript().then((Cashfree) => (instances[key] = instances[key] || Cashfree({ mode: key })));
}

// Called once the guest has something in the cart (mode unknown: the SDK host only): opens the connections to Cashfree and fetches the
// SDK in the background, so tapping Pay doesn't wait for them. Safe to call often; does it once.
export function prewarmCashfree(mode) {
  if (warmed || typeof document === "undefined") return;
  warmed = true;
  // The script loads without CORS; the SDK's own calls to the API host use CORS (hence crossOrigin).
  const hosts = [
    ["https://sdk.cashfree.com", false],
    ...(mode ? [[sdkMode(mode) === "production" ? "https://api.cashfree.com" : "https://sandbox.cashfree.com", true]] : []),
  ];
  for (const [href, cors] of hosts) {
    const link = document.createElement("link");
    link.rel = "preconnect";
    link.href = href;
    if (cors) link.crossOrigin = "anonymous";
    document.head.appendChild(link);
  }
  sdkScript().catch(() => {}); // a failure here is retried when Pay is tapped
}
