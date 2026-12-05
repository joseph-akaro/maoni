export type DeviceStatus = "awaiting_pairing" | "paired" | "revoked";

// What the dashboard shows (BR-12): includes time-based states.
export type DeviceHealth = "online" | "silent" | "never_seen" | "awaiting_pairing" | "code_expired" | "revoked";

export type DeviceSummary = {
  id: string;
  name: string;
  location: { id: string; name: string };
  survey: { id: string; name: string };
  status: DeviceStatus;
  pairingExpiresAt: Date | null;
  lastSeenAt: Date | null;
  queueDepth: number;
  appVersion: string | null;
  createdAt: Date;
};

// The identity of an authenticated kiosk (ingestion plane). One device, one organisation.
export type DevicePrincipal = {
  deviceId: string;
  sessionId: string;
  organizationId: string;
  locationId: string;
  surveyId: string;
};
