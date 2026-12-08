import { ofetch } from 'ofetch'

/**
 * The service's one outbound HTTP client (ofetch): JSON bodies and answers are handled for you,
 * `query` builds the query string and a non-2xx answer throws FetchError. ofetch's default retry
 * is kept (one retry, GET/HEAD only). There is no default timeout, because some calls (renders,
 * transforms) legitimately run long; pass `timeout` per call where a bound is wanted.
 */
const http = ofetch.create({})

export default http
