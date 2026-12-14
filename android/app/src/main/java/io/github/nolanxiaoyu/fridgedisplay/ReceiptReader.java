package io.github.nolanxiaoyu.fridgedisplay;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.media.ExifInterface;
import android.net.Uri;

import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;

final class ReceiptReader {
    private record Fragment(String text, Rect box) {}

    // OCR often returns the product and price columns in separate blocks.
    private static String rows(Text result) {
        var parts = new ArrayList<Fragment>();
        for (var block : result.getTextBlocks()) {
            for (var line : block.getLines()) {
                if (line.getBoundingBox() != null) parts.add(new Fragment(line.getText(), line.getBoundingBox()));
            }
        }
        if (parts.isEmpty()) return result.getText();
        parts.sort(Comparator.comparingInt(p -> p.box().centerY()));
        var lines = new ArrayList<String>();
        for (int i = 0; i < parts.size();) {
            var first = parts.get(i).box();
            int end = i + 1;
            while (end < parts.size()) {
                var next = parts.get(end).box();
                if (next.centerY() - first.centerY() > Math.min(first.height(), next.height()) * 0.6) break;
                end++;
            }
            var row = parts.subList(i, end);
            row.sort(Comparator.comparingInt(p -> p.box().left));
            var words = new ArrayList<String>();
            for (var part : row) words.add(part.text());
            lines.add(String.join(" ", words));
            i = end;
        }
        return String.join("\n", lines);
    }

    static String read(ContentResolver resolver, Uri uri) throws Exception {
        int rotation = 0;
        try (var stream = resolver.openInputStream(uri)) {
            if (stream != null) {
                int orientation = new ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
                rotation = switch (orientation) { case 3 -> 180; case 6 -> 90; case 8 -> 270; default -> 0; };
            }
        } catch (IOException ignored) { /* Some image types carry no EXIF. */ }
        var options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (var stream = resolver.openInputStream(uri)) { BitmapFactory.decodeStream(stream, null, options); }
        if (options.outWidth <= 0 || options.outHeight <= 0) throw new IOException("Invalid image");
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 3000
                || ((long) options.outWidth * options.outHeight / options.inSampleSize / options.inSampleSize) > 5000000) {
            options.inSampleSize *= 2;
        }
        Bitmap bitmap;
        try (var stream = resolver.openInputStream(uri)) { bitmap = BitmapFactory.decodeStream(stream, null, options); }
        if (bitmap == null) throw new IOException("Cannot decode image");
        try (var recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())) {
            return rows(Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, rotation))));
        } finally { bitmap.recycle(); }
    }
}
