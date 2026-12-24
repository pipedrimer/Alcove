import process from 'node:process';
import { handleApi } from '../../platform/api.ts';

/** Needs PLATFORM_SECRET_KEY: the key of a funded Testnet account that collects the orders. */
export default (req: Request): Promise<Response> =>
  handleApi(req, process.env.PLATFORM_SECRET_KEY);

export const config = { path: '/api/*' };
