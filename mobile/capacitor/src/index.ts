import { registerPlugin } from '@capacitor/core';
import type { GodwitEnginePlugin } from './definitions';

export * from './definitions';

export const GodwitEngine = registerPlugin<GodwitEnginePlugin>('GodwitEngine');
