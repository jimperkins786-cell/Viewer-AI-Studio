/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "1872c500de691dce40960bb85481de07"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "e2d4cc109206b57930965b25697b155e"
  }, {
    "url": "pwa-512x512.png",
    "revision": "ab2a8e61b4834fbd7c972c12cd9405bb"
  }, {
    "url": "pwa-192x192.png",
    "revision": "1a1362c05930382ad5fb324dac4baff1"
  }, {
    "url": "index.html",
    "revision": "7d80a105ed92b9d4d40390fa549c4950"
  }, {
    "url": "icon.svg",
    "revision": "95a3b78fc8faa8a4620b2734e6858231"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "d881e5c46f03986ca4090b37b8eee79c"
  }, {
    "url": "assets/index-dhdyPcO0.js",
    "revision": null
  }, {
    "url": "assets/index-CD-ly574.css",
    "revision": null
  }, {
    "url": "assets/aistudio/image_d7471584.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_23126ee4.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "d881e5c46f03986ca4090b37b8eee79c"
  }, {
    "url": "icon.svg",
    "revision": "95a3b78fc8faa8a4620b2734e6858231"
  }, {
    "url": "pwa-192x192.png",
    "revision": "1a1362c05930382ad5fb324dac4baff1"
  }, {
    "url": "pwa-512x512.png",
    "revision": "ab2a8e61b4834fbd7c972c12cd9405bb"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "e2d4cc109206b57930965b25697b155e"
  }, {
    "url": "manifest.webmanifest",
    "revision": "08298b3e69c64f890763c774749a2ae5"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/downloads\//, /^\/auth\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
