// Loads Cashfree's JS SDK (v3) from its CDN once, and starts it in the mode the server reported
// ("sandbox" or "production"). The CSP allows https://sdk.cashfree.com for exactly this script.
const SDK_URL = "https://sdk.cashfree.com/js/v3/cashfree.js";
let loading;

export function loadCashfree(mode) {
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
  return loading.then((Cashfree) => Cashfree({ mode: mode === "production" ? "production" : "sandbox" }));
}
