/**
 * Implemented by `@pwt-ms/internal-auth` InternalAuthService and provided
 * under the INTERNAL_REQUEST_VERIFIER token by InternalAuthModule.
 * Must return true only for a request with a valid, fresh, non-replayed HMAC
 * signature, and must mark the request with INTERNAL_AUTH_VERIFIED.
 */
export interface InternalRequestVerifier {
  verifyIncomingRequest(req: object): Promise<boolean>;
}
