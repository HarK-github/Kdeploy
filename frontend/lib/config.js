// The hosted version has no API: every build runs in the visitor's browser.
export const ONLINE = process.env.NEXT_PUBLIC_ONLINE === '1';
export const APP_NAME = ONLINE ? 'KOdeploy' : 'Kdeploy';
