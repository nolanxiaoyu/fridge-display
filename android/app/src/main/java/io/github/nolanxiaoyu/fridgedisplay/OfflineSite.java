package io.github.nolanxiaoyu.fridgedisplay;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

final class OfflineSite {
    static final String ORIGIN = "https://appassets.androidplatform.net";

    static boolean owns(Uri uri) {
        return "https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getEncodedAuthority());
    }

    static WebResourceResponse load(AssetManager assets, Uri uri) {
        if (!owns(uri)) return blocked();
        String path = uri.getPath();
        if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
        if (!path.matches("/(?:lib/)?[a-z]+\\.(?:js|mjs|css|html|svg)")) return blocked();
        String type = path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".html") ? "text/html"
                : path.endsWith(".css") ? "text/css" : "text/javascript";
        try {
            var response = new WebResourceResponse(type, "UTF-8", assets.open("www" + path));
            response.setResponseHeaders(Collections.singletonMap("Content-Security-Policy",
                    "default-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"));
            return response;
        } catch (IOException missing) {
            return blocked();
        }
    }

    static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
    }
}
