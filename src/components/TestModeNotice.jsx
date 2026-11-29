// Shown wherever money changes hands while the deployment runs Razorpay test keys, so nobody mistakes
// a test payment for a real one.
export default function TestModeNotice() {
  return (
    <p className="test-mode-notice" role="note">
      <strong>TEST MODE:</strong> no real money
    </p>
  );
}
