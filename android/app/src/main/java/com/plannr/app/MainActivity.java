package com.plannr.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // A reminder's "Send PDF" tap that started Plannr stays in this activity's start intent, and
        // super.onCreate hands getIntent() to the plugins every time (BridgeActivity.load()), also
        // when Android only recreates the activity: Plannr was killed while you were in WhatsApp or
        // the mail app, a change such as the system font size, "Don't keep activities". Reopening
        // from Recents gives the same intent again. The same tap would then build and hand over the
        // PDF a second time. A plain launcher intent has no notification id, so the notifications
        // plugin ignores it; a new tap still arrives through onNewIntent.
        Intent start = getIntent();
        if (savedInstanceState != null
            || (start != null && (start.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0)) {
            setIntent(new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER));
        }
        // Plannr's own storage helper (step 1.4 C2). A plugin inside the app must be registered
        // before the bridge starts.
        registerPlugin(PlannrStoragePlugin.class);
        // "Send to WhatsApp": hands the PDF to WhatsApp; the user taps Send there.
        registerPlugin(ShareToPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
