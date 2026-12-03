const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

function normalizePath(path) {
  if (!path) return '/';
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

function escapeLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compile(path) {
  const normalized = normalizePath(path);
  if (normalized === '*' || normalized === '/*') return { regex: /^.*$/, keys: [] };

  const keys = [];
  const source = normalized
    .split('/')
    .map((part) => {
      if (part.startsWith(':')) {
        keys.push(part.slice(1));
        return '([^/]+)';
      }
      return escapeLiteral(part);
    })
    .join('/');
  return { regex: new RegExp(`^${source || '/'}$`), keys };
}

function matchRoute(path, urlPath) {
  const { regex, keys } = compile(path);
  const match = regex.exec(urlPath);
  if (!match) return null;
  const params = {};
  keys.forEach((key, index) => {
    try {
      params[key] = decodeURIComponent(match[index + 1]);
    } catch {
      params[key] = match[index + 1];
    }
  });
  return params;
}

function matchPrefix(path, urlPath) {
  const prefix = normalizePath(path);
  if (prefix === '/' || prefix === '*' || prefix === '/*') return true;
  return urlPath === prefix || urlPath.startsWith(`${prefix}/`);
}

function stripPrefix(url, prefix) {
  if (!prefix || prefix === '/' || prefix === '*' || prefix === '/*') return url;
  const [pathname, search] = url.split('?');
  const rest = pathname.slice(prefix.length) || '/';
  return `${rest}${search ? `?${search}` : ''}`;
}

function isErrorHandler(handler) {
  return typeof handler === 'function' && handler.length === 4;
}

function isSubRouter(handler) {
  return Boolean(handler && typeof handler.handle === 'function');
}

function dispatch(layers, req, res, done) {
  const urlPath = (req.url || '/').split('?')[0];
  const entries = [];

  for (const layer of layers) {
    if (layer.kind === 'use') {
      if (!matchPrefix(layer.path, urlPath)) continue;
      for (const handler of layer.handlers) {
        entries.push({ handler, prefix: layer.path });
      }
      continue;
    }

    if (layer.method !== req.method) continue;
    const params = matchRoute(layer.path, urlPath);
    if (!params) continue;
    for (const handler of layer.handlers) {
      entries.push({ handler, params });
    }
  }

  let index = 0;
  let settled = false;

  function settle(error) {
    if (settled) return;
    settled = true;
    done(error);
  }

  async function next(error) {
    if (settled) return;
    if (error) {
      while (index < entries.length) {
        const entry = entries[index++];
        if (isErrorHandler(entry.handler)) {
          await entry.handler(error, req, res, next);
          if (res.finished) return;
        }
      }
      return settle(error);
    }

    while (index < entries.length) {
      const entry = entries[index++];
      const handler = entry.handler;
      if (isErrorHandler(handler)) continue;

      if (isSubRouter(handler)) {
        const originalUrl = req.url;
        let finished = false;
        let routerError;
        req.url = stripPrefix(originalUrl, entry.prefix);
        try {
          await handler.handle(req, res, (error) => {
            finished = true;
            routerError = error;
          });
        } finally {
          req.url = originalUrl;
        }
        if (finished && !res.finished) return next(routerError);
      } else {
        if (entry.params) req.params = entry.params;
        try {
          await handler(req, res, next);
        } catch (error) {
          await next(error);
          return;
        }
      }

      if (settled || res.finished) return;
    }

    return settle();
  }

  return next();
}

export function Router() {
  const layers = [];

  const router = {
    use(first, ...rest) {
      let path = '/';
      let handlers = rest;
      if (typeof first === 'string') {
        path = first;
      } else {
        handlers = [first, ...rest];
      }
      layers.push({ kind: 'use', path: normalizePath(path), handlers });
      return router;
    },
    handle(req, res, done) {
      return dispatch(layers, req, res, done || (() => {}));
    },
  };

  for (const method of METHODS) {
    router[method] = (path, ...handlers) => {
      layers.push({ kind: 'route', method: method.toUpperCase(), path: normalizePath(path), handlers });
      return router;
    };
  }
  router.all = (path, ...handlers) => {
    for (const method of METHODS) router[method](path, ...handlers);
    return router;
  };

  return router;
}

export default Router;
