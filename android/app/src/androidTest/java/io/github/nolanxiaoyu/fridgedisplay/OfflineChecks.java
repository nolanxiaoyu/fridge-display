package io.github.nolanxiaoyu.fridgedisplay;

import android.app.Activity;
import android.app.Instrumentation;
import android.os.Bundle;
import android.net.Uri;

import org.vosk.Recognizer;

import java.io.File;
import java.io.FileInputStream;

// Optional emulator fixtures in the target's cache directory, never shipped with the APK.
public final class OfflineChecks extends Instrumentation {
    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        start();
    }

    @Override public void onStart() {
        var output = new Bundle();
        var context = getTargetContext();
        try (var model = Mandarin.open(context); var recognizer = new Recognizer(model, 16000)) {
            File pcm = new File(context.getCacheDir(), "mandarin-test.pcm");
            if (pcm.isFile()) {
                try (var input = new FileInputStream(pcm)) {
                    byte[] buffer = new byte[3200];
                    int length;
                    StringBuilder speech = new StringBuilder();
                    while ((length = input.read(buffer)) > 0) {
                        if (recognizer.acceptWaveForm(buffer, length)) speech.append(Mandarin.words(recognizer.getResult()));
                    }
                    speech.append(Mandarin.words(recognizer.getFinalResult()));
                    if (speech.length() == 0) throw new AssertionError("Empty transcript");
                    output.putString("transcript", speech.toString());
                }
            }
            File receipt = new File(context.getCacheDir(), "receipt-test.png");
            if (receipt.isFile()) {
                String text = ReceiptReader.read(context.getContentResolver(), Uri.fromFile(receipt));
                if (text.isEmpty()) throw new AssertionError("Empty receipt");
                output.putString("receipt", text);
            }
            output.putString("model", "ready");
            finish(Activity.RESULT_OK, output);
        } catch (Throwable error) {
            output.putString("failure", error.toString());
            finish(Activity.RESULT_CANCELED, output);
        }
    }
}
