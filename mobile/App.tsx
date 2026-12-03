// AE Global Attendance — native shell.
//
// The mobile app renders the same web application employees and admins use in
// the browser, so every feature and fix ships to both at once and the two can
// never drift apart. The native layer adds what a browser tab cannot:
// location permission handling, the Android back button, an offline screen,
// and saving/sharing downloaded files (salary slips, CSV exports).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Linking, Platform, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';

const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? '').replace(/\/$/, '');
const WEB_ORIGIN = (() => { try { return new URL(WEB_URL).origin; } catch { return ''; } })();

type DownloadMessage = { type: 'download'; filename: string; mimeType: string; base64: string };
const MAX_DOWNLOAD_BASE64 = 20 * 1024 * 1024; // ~15 MB file
const sameOrigin = (url: string) => { try { return new URL(url).origin === WEB_ORIGIN; } catch { return false; } };

export default function App() {
  const webView = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(true);
  // Until the web app has loaded once, show the same branded screen as the native splash.
  const [firstLoadDone, setFirstLoadDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [locationDenied, setLocationDenied] = useState(false);

  // Ask for location up front so the web app's GPS request is not silently refused by the OS.
  useEffect(() => {
    void Location.requestForegroundPermissionsAsync().then(result => setLocationDenied(!result.granted)).catch(() => setLocationDenied(true));
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) { webView.current?.goBack(); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const onMessage = useCallback(async (event: WebViewMessageEvent) => {
    // Only the app's own pages may ask the phone to save files.
    if (!sameOrigin(event.nativeEvent.url)) return;
    let message: DownloadMessage;
    try { message = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (message?.type !== 'download' || typeof message.base64 !== 'string' || !message.base64 || message.base64.length > MAX_DOWNLOAD_BASE64) return;
    const safeName = String(message.filename || 'download').replace(/[^\w.\-]+/g, '_');
    const path = `${FileSystem.cacheDirectory}${safeName}`;
    await FileSystem.writeAsStringAsync(path, message.base64, { encoding: FileSystem.EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path, { mimeType: message.mimeType, dialogTitle: safeName });
  }, []);

  // Keep navigation inside the app's own site; open anything else in the system browser.
  const onShouldStartLoad = useCallback((request: WebViewNavigation) => {
    if (!WEB_ORIGIN || sameOrigin(request.url) || request.url.startsWith('about:') || request.url.startsWith('blob:')) return true;
    if (!/^(https?|mailto|tel):/i.test(request.url)) return false;
    void Linking.openURL(request.url);
    return false;
  }, []);

  if (!WEB_URL) {
    return <SafeAreaView style={styles.center}><Text style={styles.title}>App not configured</Text><Text style={styles.body}>Set EXPO_PUBLIC_WEB_URL to the AE Global Attendance web address and rebuild the app.</Text></SafeAreaView>;
  }

  return <SafeAreaView style={styles.page}>
    <StatusBar style="dark" />
    {locationDenied && <Pressable style={styles.banner} onPress={() => void Linking.openSettings()}>
      <Text style={styles.bannerText}>Location access is off. Attendance needs your location — tap to open Settings.</Text>
    </Pressable>}
    {failed ? <View style={styles.center}>
      <Text style={styles.title}>You're offline</Text>
      <Text style={styles.body}>AE Global Attendance could not be reached. Check your internet connection and try again.</Text>
      <Pressable style={styles.button} onPress={() => { setFailed(false); setLoading(true); webView.current?.reload(); }}><Text style={styles.buttonText}>Try again</Text></Pressable>
    </View> : null}
    <WebView
      ref={webView}
      style={failed ? styles.hidden : styles.page}
      source={{ uri: WEB_URL }}
      originWhitelist={__DEV__ ? ['https://*', 'http://*', 'about:*', 'blob:*'] : ['https://*', 'about:*', 'blob:*']}
      onShouldStartLoadWithRequest={onShouldStartLoad}
      geolocationEnabled
      javaScriptEnabled
      domStorageEnabled
      pullToRefreshEnabled
      allowsBackForwardNavigationGestures
      setSupportMultipleWindows={false}
      applicationNameForUserAgent="AEGlobalAttendanceApp/1.0"
      onMessage={event => void onMessage(event)}
      onNavigationStateChange={state => setCanGoBack(state.canGoBack)}
      onLoadStart={() => setLoading(true)}
      onLoadEnd={() => { setLoading(false); setFirstLoadDone(true); }}
      onError={() => { setFailed(true); setLoading(false); }}
      onHttpError={event => { if (event.nativeEvent.statusCode >= 500) setFailed(true); }}
    />
    {!firstLoadDone && !failed ? <View style={styles.launch} pointerEvents="none">
      <Image source={require('./assets/loading-logo.png')} style={styles.launchLogo} resizeMode="contain" accessibilityLabel="AE Global Attendance" />
      <ActivityIndicator size="small" color="#5b9bff" style={styles.launchSpinner} />
    </View> : loading && !failed && <View style={styles.loading} pointerEvents="none"><ActivityIndicator size="large" color="#2468db" /></View>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f4f6fa' },
  hidden: { flex: 0, height: 0, opacity: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12, backgroundColor: '#f4f6fa' },
  title: { fontSize: 22, fontWeight: '800', color: '#132238', textAlign: 'center' },
  body: { fontSize: 15, color: '#5b6b82', textAlign: 'center', lineHeight: 22 },
  button: { marginTop: 8, backgroundColor: '#2468db', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 12 },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  banner: { backgroundColor: '#fff4dd', paddingVertical: 10, paddingHorizontal: 16 },
  bannerText: { color: '#7a4b00', fontSize: 13, fontWeight: '600' },
  loading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  launch: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0f1623' },
  launchLogo: { width: 300, height: 300 },
  launchSpinner: { marginTop: 8 }
});
