import { KioskApp } from "./_components/KioskApp";

// The kiosk PWA (CLAUDE.md section 8). Everything happens on the client: it has
// to keep working with no network, from the copy the service worker saved.
export default function KioskPage() {
  return <KioskApp />;
}
