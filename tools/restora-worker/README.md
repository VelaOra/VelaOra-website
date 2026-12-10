# Restora API Worker

Source for the Cloudflare Worker at `restora-api.velaorawomen.workers.dev`
that Restora (restora.html) uses to reach Anthropic's API. Keep this copy in
step with what is deployed in Cloudflare.

The browser never chooses the model, system prompt or token limit; the
Worker sets them. Requests are accepted only from velaora.co.nz origins and
are rate limited per visitor. The API key is a Cloudflare **secret**
(`ANTHROPIC_API_KEY`) and is never in this repository.

Deploy (Cloudflare dashboard): Workers & Pages → restora-api → Edit code →
paste worker.js → Deploy. Rate limit binding: Settings → Bindings → Add →
Rate limiting, name `RESTORA_LIMITER`, 10 requests per 60 seconds.
