package com.alfredo.stickers;

import android.os.Bundle;
import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        installCrashLogger();
        // Plugins propios (deben registrarse antes de super.onCreate)
        registerPlugin(SegmenterPlugin.class);
        registerPlugin(WhatsAppPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /** Si la app peta, guarda el motivo en files/crash.txt; la web lo enseña al volver a abrir. */
    private void installCrashLogger() {
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        final File out = new File(getFilesDir(), "crash.txt");
        Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
            try (FileOutputStream fos = new FileOutputStream(out)) {
                StringWriter sw = new StringWriter();
                ex.printStackTrace(new PrintWriter(sw));
                String txt = sw.toString();
                fos.write(txt.substring(0, Math.min(txt.length(), 4000)).getBytes("UTF-8"));
            } catch (Throwable ignored) { }
            if (prev != null) prev.uncaughtException(thread, ex);
        });
    }
}
