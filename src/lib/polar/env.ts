// 'sandbox' until you're ready to take real payments.
export const POLAR_SERVER = (process.env.POLAR_SERVER === 'production' ? 'production' : 'sandbox') as 'production' | 'sandbox';
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
