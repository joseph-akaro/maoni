import { BRAND } from "@/lib/brand";

// Kiosk set-up and lock-down guidance (CLAUDE.md section 8). Static, so the
// service worker can keep it for offline use.

export default function KioskHelpPage() {
  return (
    <main className="kiosk-help">
      <h1>Setting up a {BRAND.name} kiosk</h1>

      <h2>1. Pair the device</h2>
      <ol>
        <li>In the dashboard, open Devices and add this device with its location and survey.</li>
        <li>On this device, open this page&apos;s address without &ldquo;/help&rdquo; and type the code shown.</li>
        <li>The code works once and expires after 15 minutes. If it expires, choose &ldquo;New pairing code&rdquo;.</li>
      </ol>

      <h2>2. Keep it on the survey (recommended)</h2>
      <p>
        <strong>Android tablet with Chrome</strong> (officially supported): open the kiosk in Chrome, choose the menu
        and &ldquo;Add to home screen&rdquo; or &ldquo;Install app&rdquo;, then open it from the home screen. Turn on
        screen pinning in Settings, Security, &ldquo;App pinning&rdquo;, and pin the kiosk app so customers cannot
        leave it. Set the screen timeout to the longest setting and keep the tablet on charge.
      </p>
      <p>
        <strong>iPad</strong> (works with limits): open the kiosk in Safari, Share, &ldquo;Add to Home Screen&rdquo;,
        then use Settings, Accessibility, &ldquo;Guided Access&rdquo; to lock the iPad to it. Safari may clear saved data
        if the kiosk is not opened for about a week, and it sends saved responses only while the kiosk is open, so keep
        the kiosk open and connected at least once a day.
      </p>

      <h2>3. No internet? Keep collecting</h2>
      <p>
        Responses are saved on the device and sent automatically when the connection returns. Nothing is lost or counted
        twice. Do not clear the browser&apos;s data or uninstall the app while responses are waiting.
      </p>

      <h2>Staff panel</h2>
      <p>
        Tap the coloured bar at the top five times quickly. It shows how many responses are waiting to send, when the
        device last reached the server, and lets you send now or unpair the device.
      </p>

      <p>
        <a className="kiosk-button primary" href="/k">
          Back to the kiosk
        </a>
      </p>
    </main>
  );
}
