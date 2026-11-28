// Shown over a signed-in staff screen while the server can't be reached. The screen stays usable and
// signed in; the notice goes away by itself once a retry gets through.
export default function ReconnectNotice() {
  return (
    <p className="reconnect-notice" role="status">
      Reconnecting to the server… you&apos;re still signed in.
    </p>
  );
}
