// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.turntether.phone;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.*;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import java.util.concurrent.*;
import java.io.*;
import java.net.*;
import javax.net.ssl.HttpsURLConnection;

public final class Main extends Activity {
    private WebView page;
    private static final String BASE="https://appassets.androidplatform.net/";
    private final ExecutorService sender=Executors.newSingleThreadExecutor();
    private final ExecutorService updates=Executors.newSingleThreadExecutor();
    private volatile boolean downloading;
    private void notice(String text){
        runOnUiThread(()->android.widget.Toast.makeText(this,text,android.widget.Toast.LENGTH_LONG).show());
    }
    private PackageInfo installed() throws Exception {
        return getPackageManager().getPackageInfo(getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
    }
    private void installUpdate(org.json.JSONObject offer) throws Exception {
        String tag=offer.getString("tag"),asset=offer.getString("asset");
        long length=offer.getLong("bytes"),build=offer.getLong("build");
        PackageInfo local=installed();
        if(!"dev.turntether.phone".equals(getPackageName())||build<=local.getLongVersionCode()||
            !tag.matches("v[0-9]+[.][0-9]+[.][0-9]+(?:-(?:preview|nightly)(?:[.][0-9]+)?)?")||
            !asset.matches("[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}[.]apk")||
            length<1||length>134217728||offer.getLong("until")<=System.currentTimeMillis())throw new IOException();
        URL url=new URL("https://github.com/MicaLovesKPOP/TurnTether/releases/download/"+tag+"/"+asset);
        File file=File.createTempFile("update-",".apk",getCacheDir());
        try {
            java.security.MessageDigest hash=java.security.MessageDigest.getInstance("SHA-256");
            long count=0;
            byte[] buf=new byte[32768];
            for(int hop=0;hop<5;hop++){
                HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
                try {
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(10000);c.setReadTimeout(30000);
                    int status=c.getResponseCode();
                    if(status==302||status==301||status==307||status==308||status==303){
                        url=new URL(url,c.getHeaderField("Location"));
                        if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||url.getPort()!=-1||
                            !java.util.Arrays.asList("release-assets.githubusercontent.com","objects.githubusercontent.com","github-releases.githubusercontent.com").contains(url.getHost()))throw new IOException();
                        continue;
                    }
                    if(status!=200)throw new IOException();
                    try(InputStream in=c.getInputStream();FileOutputStream out=new FileOutputStream(file)){
                        int n;
                        while((n=in.read(buf))!=-1){
                            count+=n;if(count>length||Thread.currentThread().isInterrupted())throw new IOException();
                            hash.update(buf,0,n);out.write(buf,0,n);
                        }
                    }
                    break;
                }finally{c.disconnect();}
            }
            String hex=String.format(java.util.Locale.ROOT,"%064x",new java.math.BigInteger(1,hash.digest()));
            if(count!=length||!hex.equals(offer.getString("sha256")))throw new IOException();
            PackageInfo apk=getPackageManager().getPackageArchiveInfo(file.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
            if(apk==null||!getPackageName().equals(apk.packageName)||apk.getLongVersionCode()!=build||
                !offer.getString("version").equals(apk.versionName.split("-",2)[0])||
                apk.signingInfo==null||local.signingInfo==null||local.signingInfo.getApkContentsSigners().length!=1||
                !java.util.Arrays.equals(apk.signingInfo.getApkContentsSigners(),local.signingInfo.getApkContentsSigners()))throw new IOException();
            PackageInstaller pi=getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getPackageName());
            if(android.os.Build.VERSION.SDK_INT>=31)params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
            int id=pi.createSession(params);
            try(PackageInstaller.Session session=pi.openSession(id)){
                try(FileInputStream in=new FileInputStream(file);OutputStream out=session.openWrite("base.apk",0,length)){
                    int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);
                    session.fsync(out);
                }
                if(isDestroyed()||!foreground||offer.getLong("until")<=System.currentTimeMillis())throw new IOException();
                Intent result=new Intent(this,InstallResult.class).setAction("dev.turntether.UPDATE");
                int flags=android.app.PendingIntent.FLAG_UPDATE_CURRENT;
                if(android.os.Build.VERSION.SDK_INT>=31)flags|=android.app.PendingIntent.FLAG_MUTABLE;
                session.commit(android.app.PendingIntent.getBroadcast(this,id,result,flags).getIntentSender());
            }catch(Exception e){pi.abandonSession(id);throw e;}
        }finally{file.delete();}
    }
    private static volatile boolean foreground;
    public static final class InstallResult extends android.content.BroadcastReceiver {
        @Override public void onReceive(android.content.Context context,Intent result){
            int status=result.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
            if(status==PackageInstaller.STATUS_PENDING_USER_ACTION){
                Intent prompt=result.getParcelableExtra(Intent.EXTRA_INTENT);
                if(prompt!=null&&foreground)try{
                    context.startActivity(prompt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));return;
                }catch(RuntimeException ignored){}
                int id=result.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
                if(id>=0)try{context.getPackageManager().getPackageInstaller().abandonSession(id);}catch(RuntimeException ignored){}
            }
            android.widget.Toast.makeText(context,status==PackageInstaller.STATUS_SUCCESS?"Update installed":"Update cancelled or unavailable",android.widget.Toast.LENGTH_LONG).show();
        }
    }
    public final class Bridge {
        @JavascriptInterface public String identity(){
            try{
                PackageInfo p=installed();
                return new org.json.JSONObject().put("packageName",getPackageName()).put("build",p.getLongVersionCode())
                    .put("version",p.versionName.split("-",2)[0]).toString();
            }catch(Exception e){return "null";}
        }
        @JavascriptInterface public void update(String json){
            if(json==null||json.length()>2048||!getPackageName().equals("dev.turntether.phone"))return;
            runOnUiThread(()->{
                if(!foreground||downloading||isDestroyed())return;
                new android.app.AlertDialog.Builder(Main.this).setTitle("Update TurnTether?")
                    .setMessage("Download the verified APK from GitHub and open Android’s installation prompt. Finish any pending replies first.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Continue",(dialog,which)->{
                        if(downloading)return;
                        if(!getPackageManager().canRequestPackageInstalls()){
                            notice("Allow installation from TurnTether, then tap Update again.");
                            try{startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,android.net.Uri.parse("package:"+getPackageName())));}
                            catch(RuntimeException ignored){}
                            return;
                        }
                        downloading=true;notice("Downloading and checking update…");
                        updates.execute(()->{
                            try{installUpdate(new org.json.JSONObject(json));}
                            catch(Exception e){notice("Update unavailable or verification failed. Reconnect and check again.");}
                            finally{downloading=false;}
                        });
                    }).show();
            });
        }

        @JavascriptInterface public void showLicense(){
            runOnUiThread(()->{
                if(isFinishing()||isDestroyed())return;
                StringBuilder terms=new StringBuilder("Copyright © 2026 MicaLovesKPOP and TurnTether contributors.\nGNU AGPL version 3 or any later version. No warranty.\n\n");
                try(BufferedReader in=new BufferedReader(new InputStreamReader(getAssets().open("LICENSE"),"UTF-8"))){
                    String line;
                    while((line=in.readLine())!=null)terms.append(line).append('\n');
                }catch(IOException e){terms.append("See LICENSE in the source repository.");}
                new android.app.AlertDialog.Builder(Main.this)
                    .setTitle("TurnTether · AGPL-3.0-or-later")
                    .setMessage(terms.toString())
                    .setPositiveButton("Close",null)
                    .setNeutralButton("Source code",(dialog,which)->{
                        String url="https://github.com/MicaLovesKPOP/TurnTether";
                        try{startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(url)));}
                        catch(android.content.ActivityNotFoundException e){android.widget.Toast.makeText(Main.this,url,android.widget.Toast.LENGTH_LONG).show();}
                    }).show();
            });
        }
        @JavascriptInterface public String routes(){
            return getSharedPreferences("private",0).getString("routes","{}");
        }
        @JavascriptInterface public void saveRoutes(String value){
            if(value.length()<=4096)getSharedPreferences("private",0).edit().putString("routes",value).apply();
        }
        @JavascriptInterface public String load(){
            return getSharedPreferences("private",0).getString("pair","");
        }
        @JavascriptInterface public void save(String value){
            if(!value.equals(load()))cache("");
            if(value.isEmpty()||value.matches("[0-9a-f]{32}"))
                getSharedPreferences("private",0).edit().putString("pair",value).apply();
        }
        @JavascriptInterface public String cached(){
            return getSharedPreferences("private",0).getString("history","");
        }
        @JavascriptInterface public void cache(String data){
            if(data.length()<2000000)getSharedPreferences("private",0).edit().putString("history",data).apply();
        }
        @JavascriptInterface public String loadQuota(){
            return getSharedPreferences("private",0).getString("publicQuota",null);
        }
        @JavascriptInterface public boolean saveQuota(String data){
            return data.length()<8192 && getSharedPreferences("private",0).edit().putString("publicQuota",data).commit();
        }
        @JavascriptInterface public void publish(String topic,String packet,String id){
            if(!topic.matches("tt1-[0-9a-f]{40}")||!packet.matches("[A-Za-z0-9+/=]{1,4000}")||!id.matches("[0-9a-f-]{36}"))return;
            sender.execute(()->{
                HttpsURLConnection c=null;
                try{
                    c=(HttpsURLConnection)new URL("https://ntfy.sh/"+topic).openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(8000);
                    c.setRequestMethod("POST");
                    c.setRequestProperty("Cache","no");
                    c.setRequestProperty("Firebase","no");
                    c.setRequestProperty("Content-Type","text/plain");
                    c.setDoOutput(true);
                    c.setFixedLengthStreamingMode(packet.length());
                    try(OutputStream out=c.getOutputStream()){out.write(packet.getBytes("US-ASCII"));}
                    int status=c.getResponseCode();
                    String retry=c.getHeaderField("Retry-After");
                    String retryJson=org.json.JSONObject.quote(retry==null?"":retry);
                    if(status!=200)runOnUiThread(()->{
                        if(!isDestroyed())page.evaluateJavascript("window.deliveryFailed('"+id+"',"+status+(status==429?","+retryJson:"")+")",null);
                    });
                }catch(Exception e){
                    runOnUiThread(()->{if(!isDestroyed())page.evaluateJavascript("window.deliveryFailed('"+id+"')",null);});
                }finally{if(c!=null)c.disconnect();}
            });
        }
    }
    public void onCreate(Bundle b){
        super.onCreate(b);
        page=new WebView(this);
        page.setBackgroundColor(0xff000000);
        android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
        frame.addView(page);
        setContentView(frame);
        if(android.os.Build.VERSION.SDK_INT>=35){
            frame.setOnApplyWindowInsetsListener((v,i)->{
                android.graphics.Insets a=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.ime()|WindowInsets.Type.displayCutout());
                v.setPadding(a.left,a.top,a.right,a.bottom);return WindowInsets.CONSUMED;
            });
        }
        WebSettings s=page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        page.setWebChromeClient(new WebChromeClient());
        page.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
            public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
                String u=r.getUrl().toString();
                for(String f:new String[]{"index.html","routes.mjs","wire.mjs","phone.mjs","quota.mjs","sync.mjs"}){
                    if(u.equals(BASE+f))try{
                        return new WebResourceResponse(f.endsWith(".html")?"text/html":"text/javascript","UTF-8",getAssets().open(f));
                    }catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        page.addJavascriptInterface(new Bridge(),"Android");
        page.loadUrl(BASE+"index.html");
    }
    @Override protected void onPause(){foreground=false;super.onPause();if(page!=null)page.evaluateJavascript("window.turnTetherForeground && window.turnTetherForeground(false)",null);}
    @Override protected void onResume(){super.onResume();foreground=true;if(page!=null)page.evaluateJavascript("window.turnTetherForeground && window.turnTetherForeground(true)",null);}
    public void onBackPressed(){page.evaluateJavascript("window.goBack && window.goBack()",v->{if(!"true".equals(v))moveTaskToBack(true);});}
    protected void onDestroy(){updates.shutdownNow();sender.shutdownNow();page.destroy();super.onDestroy();}
}
