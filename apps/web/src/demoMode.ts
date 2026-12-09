// Demonstration content is an explicit development choice, never a fallback in production.
export const demoEnabled = import.meta.env?.DEV && import.meta.env?.VITE_SOUL_DEMO === 'true';
