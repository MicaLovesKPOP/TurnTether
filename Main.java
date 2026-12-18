// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.turntether.phone;
import android.app.Activity;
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
    public final class Bridge {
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
    @Override protected void onPause(){super.onPause();if(page!=null)page.evaluateJavascript("window.turnTetherForeground && window.turnTetherForeground(false)",null);}
    @Override protected void onResume(){super.onResume();if(page!=null)page.evaluateJavascript("window.turnTetherForeground && window.turnTetherForeground(true)",null);}
    public void onBackPressed(){page.evaluateJavascript("window.goBack && window.goBack()",v->{if(!"true".equals(v))moveTaskToBack(true);});}
    protected void onDestroy(){sender.shutdownNow();page.destroy();super.onDestroy();}
}
