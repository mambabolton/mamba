import { createApp } from './app.mjs';
import { claudeRecognizer } from './recognize.mjs';

const appFor = (env) => createApp({ recognize: (image) => claudeRecognizer(env.ANTHROPIC_API_KEY)(image) });

export default {
  fetch: (request, env) => appFor(env).fetch(request, env),
  scheduled: (event, env) => appFor(env).scheduled(event, env),
};
