/**
 * Emergency faculty passes never run out: the QR stays valid until it is used or cancelled.
 * Stored as a far-off date (the QR's expiry column is required); screens show "No time limit".
 */
export const NO_EXPIRY_QR_END = new Date("2099-12-31T18:29:59.000Z");

/** True for a QR saved with no time limit */
export const isNoExpiry = (expiresAt: string | Date | null | undefined) => !!expiresAt && new Date(expiresAt).getTime() >= NO_EXPIRY_QR_END.getTime() - 24 * 60 * 60 * 1000;
