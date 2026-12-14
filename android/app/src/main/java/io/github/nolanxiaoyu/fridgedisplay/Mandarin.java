package io.github.nolanxiaoyu.fridgedisplay;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;

import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.zip.ZipInputStream;

// One short foreground session. Audio is consumed in memory and never written to disk.
final class Mandarin {
    private static final String MODEL = "vosk-model-small-cn-0.22";
    private static final int RATE = 16000;
    private volatile boolean stopped;

    void stop() { stopped = true; }

    static synchronized Model open(Context context) throws IOException {
        var root = context.getNoBackupFilesDir();
        var dir = new File(root, MODEL);
        var ready = new File(dir, ".ready");
        if (!ready.isFile()) {
            try (var zip = new ZipInputStream(context.getAssets().open(MODEL + ".zip"))) {
                for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                    if (entry.isDirectory()) continue;
                    File out = new File(root, entry.getName());
                    if (!out.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) {
                        throw new IOException("Invalid model file");
                    }
                    Files.createDirectories(out.toPath().getParent());
                    Files.copy(zip, out.toPath(), StandardCopyOption.REPLACE_EXISTING);
                }
            }
            Files.createFile(ready.toPath());
        }
        return new Model(dir.getAbsolutePath());
    }

    static String words(String json) throws Exception {
        return new JSONObject(json).optString("text").replace(" ", "");
    }

    @SuppressLint("MissingPermission") // Activity requests RECORD_AUDIO for this option only.
    String listen(Context context, Runnable listening) throws Exception {
        try (var model = open(context); var recognizer = new Recognizer(model, RATE)) {
            if (stopped) return "";
            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min < 0) throw new IOException("Unsupported audio format");
            var mic = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE * 2));
            var result = new StringBuilder();
            try {
                if (stopped) return "";
                mic.startRecording();
                if (mic.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException("Microphone unavailable");
                listening.run();
                long end = SystemClock.elapsedRealtime() + 30000;
                var samples = new short[1600];
                while (!stopped && SystemClock.elapsedRealtime() < end) {
                    int count = mic.read(samples, 0, samples.length);
                    if (count < 0) throw new IOException("Audio capture stopped");
                    if (recognizer.acceptWaveForm(samples, count)) {
                        result.append(words(recognizer.getResult())).append("，");
                    }
                }
            } finally { mic.release(); }
            return result.append(words(recognizer.getFinalResult())).toString().replaceAll("，+$", "");
        }
    }
}
