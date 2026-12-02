// Shown wherever money changes hands while the gateway runs on test keys (or Cashfree's sandbox), so nobody mistakes
// a test payment for a real one.
export default function TestModeNotice() {
  return (
    <p className="test-mode-notice" role="note">
      <strong>TEST MODE:</strong> no real money
    </p>
  );
}
