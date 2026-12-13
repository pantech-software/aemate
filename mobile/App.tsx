// AE Global Attendance — native shell.
//
// The mobile app renders the same web application employees and admins use in
// the browser, so every feature and fix ships to both at once and the two can
// never drift apart. The native layer adds what a browser tab cannot:
// location permission handling, the Android back button, an offline screen,
// and saving/sharing downloaded files (salary slips, CSV exports).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Linking, Platform, Pressable, SafeAreaView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';

const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? '').replace(/\/$/, '');
const WEB_ORIGIN = (() => { try { return new URL(WEB_URL).origin; } catch { return ''; } })();

type DownloadMessage = { type: 'download'; filename: string; mimeType: string; base64: string };
type PushRegisterMessage = { type: 'push-register'; ask?: boolean };
// The page tells the app its appearance so the status bar and edges match (light page: dark icons, and the reverse).
type ThemeMessage = { type: 'theme'; theme: 'light' | 'dark' };
const PAGE_BACKGROUND = { light: '#ffffff', dark: '#111a2b' } as const;
// The page asks the app for the position before a punch. Read natively, Android also reports whether it comes from
// a mock location provider (a "fake GPS" app); the server refuses those punches.
type LocationMessage = { type: 'location'; id: string };
// Tells the page this build can answer location requests (older builds cannot; the page then uses the browser's).
const ANNOUNCE_NATIVE_LOCATION = 'window.AENativeLocation = true; true;';

async function readLocation(): Promise<{ ok: boolean; latitude?: number; longitude?: number; accuracy?: number; mocked?: boolean }> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) return { ok: false };
    // A reading from the last few seconds is instant; otherwise ask for a fresh, precise one.
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 10_000, requiredAccuracy: 75 });
    const position = recent ?? await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 14_000))
    ]);
    if (!position) return { ok: false };
    const { latitude, longitude, accuracy } = position.coords;
    return { ok: true, latitude, longitude, accuracy: accuracy ?? undefined, ...(typeof position.mocked === 'boolean' ? { mocked: position.mocked } : {}) };
  } catch { return { ok: false }; }
}

// Announcements arrive as phone notifications. Show them even while the app is open.
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }) });

/** Asks for permission (only when `ask`) and returns this phone's Expo push token, or why there is none. */
async function getPushToken(ask: boolean): Promise<{ token?: string; status: 'granted' | 'denied' | 'undetermined' | 'unavailable' }> {
  if (!Device.isDevice) return { status: 'unavailable' };
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('announcements', { name: 'Announcements', importance: Notifications.AndroidImportance.HIGH, lightColor: '#2468db', vibrationPattern: [0, 200, 120, 200] });
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return { status: status === 'denied' ? 'denied' : 'undetermined' };
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? (Constants as any).easConfig?.projectId;
  if (!projectId) { console.warn('Push notifications need an EAS project id: run `eas init` in mobile/.'); return { status: 'unavailable' }; }
  try { return { status: 'granted', token: (await Notifications.getExpoPushTokenAsync({ projectId })).data }; }
  catch (error) { console.warn('Could not get a push token', error); return { status: 'unavailable' }; }
}
const MAX_DOWNLOAD_BASE64 = 20 * 1024 * 1024; // ~15 MB file
const sameOrigin = (url: string) => { try { return new URL(url).origin === WEB_ORIGIN; } catch { return false; } };

export default function App() {
  const webView = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(true);
  // Until the web app has loaded once, show the same branded screen as the native splash.
  const [firstLoadDone, setFirstLoadDone] = useState(false);
  // A notification tap opens its page (e.g. the announcement). Before the first load, start there instead.
  const [startUri, setStartUri] = useState(WEB_URL);
  const firstLoadDoneRef = useRef(false);
  const lastResponse = Notifications.useLastNotificationResponse();
  const handledNotification = useRef<string | null>(null);
  useEffect(() => {
    // Each tap is handled once (the hook can report the same response again on re-render).
    const id = lastResponse?.notification.request.identifier;
    if (!lastResponse || lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER || !id || handledNotification.current === id) return;
    handledNotification.current = id;
    const path = lastResponse.notification.request.content.data?.url;
    if (typeof path !== 'string' || !path.startsWith('/') || !WEB_URL) return;
    const target = `${WEB_URL}${path}`;
    if (!firstLoadDoneRef.current) setStartUri(target);
    else webView.current?.injectJavaScript(`window.location.assign(${JSON.stringify(target)}); true;`);
  }, [lastResponse]);
  // A notification arriving while the app is open refreshes the bell count in the page.
  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(() => { webView.current?.injectJavaScript("window.dispatchEvent(new Event('ae-announcement-push')); true;"); });
    return () => subscription.remove();
  }, []);
  const [failed, setFailed] = useState(false);
  const systemScheme = useColorScheme();
  const [pageTheme, setPageTheme] = useState<'light' | 'dark' | null>(null);
  const theme = pageTheme ?? (systemScheme === 'dark' ? 'dark' : 'light');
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
    let message: DownloadMessage | PushRegisterMessage | ThemeMessage | LocationMessage;
    try { message = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (message?.type === 'theme') { if (message.theme === 'light' || message.theme === 'dark') setPageTheme(message.theme); return; }
    if (message?.type === 'location') {
      const id = String(message.id ?? '').slice(0, 64);
      const result = await readLocation();
      webView.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('ae-native-location', { detail: ${JSON.stringify({ id, ...result })} })); true;`);
      return;
    }
    if (message?.type === 'push-register') {
      // The page saves the token for the signed-in employee.
      const result = await getPushToken(!!message.ask);
      webView.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('ae-native-push-token', { detail: ${JSON.stringify(result)} })); true;`);
      return;
    }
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

  return <SafeAreaView style={[styles.page, { backgroundColor: PAGE_BACKGROUND[theme] }]}>
    <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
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
      style={failed ? styles.hidden : [styles.page, { backgroundColor: PAGE_BACKGROUND[theme] }]}
      source={{ uri: startUri }}
      originWhitelist={__DEV__ ? ['https://*', 'http://*', 'about:*', 'blob:*'] : ['https://*', 'about:*', 'blob:*']}
      onShouldStartLoadWithRequest={onShouldStartLoad}
      geolocationEnabled
      injectedJavaScriptBeforeContentLoaded={ANNOUNCE_NATIVE_LOCATION}
      javaScriptEnabled
      domStorageEnabled
      pullToRefreshEnabled
      allowsBackForwardNavigationGestures
      setSupportMultipleWindows={false}
      applicationNameForUserAgent="AEGlobalAttendanceApp/1.0"
      onMessage={event => void onMessage(event)}
      onNavigationStateChange={state => setCanGoBack(state.canGoBack)}
      onLoadStart={() => setLoading(true)}
      onLoadEnd={() => { setLoading(false); setFirstLoadDone(true); firstLoadDoneRef.current = true; }}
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
