// Prints a new authenticator secret for the operator console. Nothing is saved: add it to your
// authenticator app (enter the setup key), then store the same value as the Worker secret
// OPERATOR_TOTP_SECRET. Until that secret is set, operator sign-in needs only the password.
import { base32Encode, generateSecret, otpauthUri } from "../worker/totp.js";

const secret = base32Encode(generateSecret());
console.log(`Setup key: ${secret}`);
console.log(`Or open this on your phone: ${otpauthUri({ secret, account: "operator", issuer: "CornerQR" })}`);
console.log("Then run: npx.cmd wrangler secret put OPERATOR_TOTP_SECRET   (paste the setup key when asked)");
