package io.github.nolanxiaoyu.fridgedisplay;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.util.Map;

final class QrDecoder {
    private QrDecoder() {}

    static String decode(int[] pixels, int width, int height) throws ReaderException {
        var source = new RGBLuminanceSource(width, height, pixels);
        var reader = new QRCodeReader();
        var hints = Map.of(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        try {
            return reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints).getText();
        } catch (ReaderException noCode) {
            return reader.decode(new BinaryBitmap(new HybridBinarizer(source.invert())), hints).getText();
        }
    }
}
