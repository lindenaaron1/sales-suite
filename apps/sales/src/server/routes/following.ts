import { routesFor } from '../http/route.js';
import { follow, isFollowing, unfollow } from '../records/following.js';

/** Each answers `{ following }` for the person who asks. */
export const followingRoutes = routesFor('page', [
  { method: 'GET', path: '/following/:id', need: 'in', run: (call) => isFollowing(call, call.params.id('id')) },
  { method: 'PUT', path: '/following/:id', need: 'in', run: (call) => follow(call, call.params.id('id')) },
  { method: 'DELETE', path: '/following/:id', need: 'in', run: (call) => unfollow(call, call.params.id('id')) },
]);
