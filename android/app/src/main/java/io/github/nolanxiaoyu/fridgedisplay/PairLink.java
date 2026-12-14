package io.github.nolanxiaoyu.fridgedisplay;

import java.net.URI;
import java.util.Locale;

record PairLink(URI origin, String key, boolean display) {
    static PairLink parse(String raw) {
        var input = URI.create(raw.trim());
        var scheme = input.getScheme() == null ? "" : input.getScheme().toLowerCase(Locale.ROOT);
        var host = input.getHost();
        var path = input.getRawPath();
        var query = input.getRawQuery();
        var fragment = input.getRawFragment();
        if ((!scheme.equals("https") && !scheme.equals("http")) || host == null || host.equalsIgnoreCase("appassets.androidplatform.net")
                || input.getRawUserInfo() != null || input.getPort() == 0 || input.getPort() > 65535
                || (!path.isEmpty() && !path.equals("/") && !path.equals("/index.html"))
                || (query != null && !query.equals("view=display"))
                || fragment == null || !fragment.matches("key=[A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("Use a Fridge Display pairing link.");
        }
        if (scheme.equals("http") && !privateIpv4(host)) {
            throw new IllegalArgumentException("Use your computer's private Wi-Fi address or HTTPS.");
        }
        var authority = input.getRawAuthority().toLowerCase(Locale.ROOT);
        return new PairLink(URI.create(scheme + "://" + authority), fragment.substring(4), query != null);
    }

    String page() {
        return origin + "/" + (display ? "?view=display" : "") + "#key=" + key;
    }

    boolean matchesOrigin(String address) {
        try {
            var url = URI.create(address);
            return origin.getScheme().equalsIgnoreCase(url.getScheme())
                    && origin.getHost().equalsIgnoreCase(url.getHost())
                    && port(origin) == port(url) && url.getRawUserInfo() == null;
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    private static int port(URI url) {
        return url.getPort() >= 0 ? url.getPort() : "https".equalsIgnoreCase(url.getScheme()) ? 443 : 80;
    }

    private static boolean privateIpv4(String host) {
        if (!host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return false;
        var parts = host.split("\\.");
        var numbers = new int[4];
        for (int i = 0; i < 4; i++) {
            numbers[i] = Integer.parseInt(parts[i]);
            if (numbers[i] > 255 || !Integer.toString(numbers[i]).equals(parts[i])) return false;
        }
        int first = numbers[0];
        int second = numbers[1];
        return first == 10 || (first == 172 && second >= 16 && second <= 31)
                || (first == 192 && second == 168) || (first == 169 && second == 254)
                || (first == 100 && second >= 64 && second <= 127);
    }
}
