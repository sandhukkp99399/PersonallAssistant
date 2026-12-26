# Mobile app

Not started. The API is ready for it: sign in with the header `X-Client-Type: mobile` to receive the refresh token in the response body, keep it in the device's secure storage, and reuse `packages/api-client`, `shared-types` and `shared-validation`. Push delivery still has to be built; the API only stores the device token.
