import { createContext } from 'react';

/** True inside the staff screen viewer: screens show sample data and never write. */
export const DemoMode = createContext(false);
