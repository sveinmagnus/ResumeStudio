/**
 * The browser's one way to talk to the server. Every call goes through `api`;
 * the methods live by area in ./api/ and are composed here, so callers (and
 * tests spying on `api.x`) see one object.
 */
import { accountApi } from './api/accountApi'
import { resumesApi } from './api/resumesApi'
import { assistApi } from './api/assistApi'
import { adminApi } from './api/adminApi'

export * from './api/http'
export * from './api/types'
export { forgetIdentity } from './api/accountApi'

export const api = { ...accountApi, ...resumesApi, ...assistApi, ...adminApi }
