import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {SafeAreaProvider, SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  StyleSheet,
  Alert,
  TextInput,
  Modal,
  ImageBackground,
  Share,
  Platform,
  Dimensions,
  Linking,
  AppState,
  Vibration
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import appConfig from './app.json';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Notifications from 'expo-notifications';
import * as Clipboard from 'expo-clipboard';
import {captureRef} from 'react-native-view-shot';
import * as Location from 'expo-location';
import LiveLocationDashboard from './LiveLocationDashboard';
import {WAREHOUSE_MAP_LINKS} from './warehouseLocations';
import {getVehicleLocationConfig, saveVehicleLocationAssignment, startVehicleLocationTracking, stopVehicleLocationTracking, ensureVehicleLocationTracking, normalizeVehicleId, getLocationDeviceToken, setLocationDeviceToken, getLocationDiagnostics, LOCATION_CONFIG_KEY} from './LocationService';
import {CENTRAL_API_ENABLED, db} from './firebaseConfig';
import {apiLogin,apiLogout,apiMe,api,apiPatchSchedule,apiApproveProposal,apiRejectProposal,collection,doc,setDoc,getDoc,onSnapshot,serverTimestamp,addDoc,query,where,updateDoc,deleteField,orderBy,limit,runTransaction} from './apiClient';
import NowDashboard from './NowDashboard';
import KamagPanel from './KamagPanel';
import {MojeBackdrop,MojeTruckIcon} from './MojeVisuals';
import ScheduleLayers,{SlotMarks} from './ScheduleLayers';
import ScheduleRangePanel,{ScheduleRangeSelector} from './ScheduleRangePanel';
import {layerScopeKey,layerGeometryKey,layerExportReady,layerBadges,layerBadgeText} from './scheduleLayers.mjs';
import AvailabilityPanel from './AvailabilityPanel';
import {openKamagSession} from './apiClient';
import {plusDays} from './kamagViewModel.mjs';
import {confirmedMainPatch,checkMainAvailability,equalMainJson} from './scheduleHelpers';
import OwnerRead from './OwnerRead';
import AdminUsersPanel from './AdminUsersPanel';
import {canAssignPersonToDay, isValidScheduleConditions, isValidScheduleWeekMap, isValidWeekIdMap, maxAdditionalAssignments} from './scheduleEngine';
import {normalizeRecoveryBalances, normalizeRecoveryLedger} from './recoveryLedger';
import {monday, addDays, iso, shortDate, fullDate, timestampMillis, weekDateKey} from './scheduleDates';
import {emptyWeek, generateWeek, cloneWeek, shiftTime, hexToRgb, contrastText} from './scheduleHelpers';
import {canExportConfirmedSchedule,validateShiftLength,validateWeeklyTimes,validateWeekPlan,validateBackupWeekTimes,backupDefaultTimes,hasSupportedWeekSystem,hasPlannedShifts,planAutomaticWeeks,planWeeklyDurationRepair,advanceDurationConfirmationContext} from './scheduleHelpers';
import {isNewerAppVersion} from './appUpdate';
import {compactWarehouse,parseReportDurationMinutes,formatReportDuration,parseHM,getLastReportForStatus as getLastReportForStatusFromHistory} from './reportHelpers';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false
  })
});

const KEY = 'grafik-pracy-v5';
const LEGACY_KEY = 'grafik-pracy-v4';
const REPORT_PREFS_KEY = 'grafik-pracy-reports-v1';
const REPORT_NOTIFICATION_IDS_KEY = 'grafik-pracy-report-notification-ids-v1';
const REPORT_LAST_HANDLED_NOTIFICATION_KEY = 'grafik-pracy-report-last-handled-notification-v1';
const REPORT_NOTIFICATION_CHANNEL_ID = 'work-report-alarm';
const WEEKLY_SUMMARY_NOTIFICATION_CHANNEL_ID = 'weekly-summary-ready';
const WEEKLY_SUMMARY_SCHEDULE_KEY = 'grafik-pracy-weekly-summary-schedule-v1';
const EXPORT_DIRECTORY_KEY = 'grafik-pracy-export-directory-v1';
const REMEMBER_LOGIN_KEY = 'grafik-pracy-remember-login-v1';
const REPORT_HISTORY_KEY = 'grafik-pracy-whatsapp-reports-v1';
const VIEW_PREFS_KEY = 'grafik-pracy-view-preferences-v1';
const VIEW_TEMPLATE_OPTIONS = {table:[{id:'classic',label:'Klasyczna tabela'},{id:'dark',label:'Nocny neon'},{id:'colorful',label:'Editorial'},{id:'compact',label:'Minimalistyczna'},{id:'swiss',label:'Swiss grid'},{id:'matrix',label:'Kontrastowy matrix'},{id:'planner',label:'Planer tygodniowy'},{id:'neon',label:'Neon cyberpunk'},{id:'pastel',label:'Pastelowy planer'},{id:'outline',label:'Czysty kontur'},{id:'industrial',label:'Industrial steel'},{id:'pop',label:'Pop art yellow'},{id:'mint',label:'Mint gradient'}],list:[{id:'simple',label:'Chronologiczna'},{id:'colorful',label:'Editorial list'},{id:'compact',label:'Kompaktowa'},{id:'timeline',label:'Oś czasu'},{id:'magazine',label:'Magazynowa'},{id:'neon',label:'Neon cyberpunk'},{id:'pastel',label:'Pastelowy planer'},{id:'outline',label:'Czysty kontur'},{id:'industrial',label:'Industrial steel'},{id:'pop',label:'Pop art yellow'},{id:'mint',label:'Mint gradient'}],cards:[{id:'calendar',label:'Kalendarzowa'},{id:'modern',label:'Karty premium'},{id:'compact',label:'Minimalistyczne'},{id:'bento',label:'Bento dashboard'},{id:'ticket',label:'Karty biletowe'},{id:'neon',label:'Neon cyberpunk'},{id:'pastel',label:'Pastelowy planer'},{id:'outline',label:'Czysty kontur'},{id:'industrial',label:'Industrial steel'},{id:'pop',label:'Pop art yellow'},{id:'mint',label:'Mint gradient'}],summary:[{id:'neon',label:'Neon cyberpunk'},{id:'pastel',label:'Pastelowy planer'},{id:'outline',label:'Czysty kontur'},{id:'industrial',label:'Industrial steel'},{id:'pop',label:'Pop art yellow'},{id:'mint',label:'Mint gradient'},{id:'classic',label:'Klasyczne podsumowanie'}]};

const DEFAULT_PEOPLE = {
  P: {name: 'Paweł Błoński', color: '#4f8cff'},
  M: {name: 'Mateusz Liber', color: '#8f6cff'},
  L: {name: 'Łukasz Kołodziej', color: '#35c98a'}
};
const COLOR_PALETTE = [
  '#ef4444','#f97316','#f59e0b','#eab308','#84cc16','#22c55e','#10b981','#14b8a6',
  '#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef','#ec4899',
  '#f43f5e','#fb7185','#a16207','#65a30d','#15803d','#0f766e','#0369a1','#1d4ed8',
  '#4338ca','#7e22ce','#be185d','#78716c','#64748b','#334155'
];
const WAREHOUSES = ['PNT B','PNT C','UNICO','SP3','DC2','DC1','DC3','ECE','PNT A','GLP B','GLP C'];
const DAYS = ['Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota','Niedziela'];
const formatProposalDay = (weekKey, day) => {
  if (!Number.isInteger(day) || day < 0 || day > 6) return 'data nieznana';
  const unknown = DAYS[day] + ' (data nieznana)';
  if (typeof weekKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(weekKey) || weekKey.startsWith('0000-')) return unknown;
  const date = new Date(weekKey + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== weekKey || date.getUTCDay() !== 1) return unknown;
  date.setUTCDate(date.getUTCDate() + day);
  if (date.getUTCFullYear() > 9999) return unknown;
  const [year, month, dayOfMonth] = date.toISOString().slice(0,10).split('-');
  return `${DAYS[day]} ${dayOfMonth}.${month}.${year}`;
};
const RATES = {10: 300, 12: 360};
// The central API is authoritative. Never expose private conflict details in the
// shared main schedule: only a neutral unavailability / validation message.
const mainCollisionMessage = code => code==='KAMAG_COLLISION'
  ? 'Nie zapisano zmiany: pracownik jest niedostępny w tym przedziale. Sprawdź grafik przed ponowną edycją.'
  : code==='KAMAG_MAIN_UNAVAILABLE'||code==='KAMAG_BINDING_REQUIRED'
    ? 'Nie zapisano zmiany: serwer nie może potwierdzić dostępności pracownika. Odśwież grafik.'
    : code==='RECOVERY_STALE'||code==='RECOVERY_ATOMIC_REQUIRED'
      ? 'Nie zapisano zmiany: serwer wymaga aktualnego, wspólnego zapisu grafiku i rozliczenia. Odśwież dane.' : '';

const DEFAULT_TIMES = {
  8: {s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},
  10: {s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
  12: {s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}
};

const APP_VERSION = appConfig.expo.version;
const APP_UPDATE_CHECK_KEY = 'grafik-pracy-app-update-check-v2';
const APP_UPDATE_CHECK_INTERVAL = 60 * 60 * 1000;

function AppUpdateBanner({update, onDismiss}) {
  if (!update) return null;
  return (
    <View style={{marginHorizontal:12,marginTop:8,marginBottom:8,padding:12,borderRadius:12,backgroundColor:'#24364b',borderWidth:1,borderColor:'#4f8cff'}}>
      <Text style={{color:'#fff',fontWeight:'800',fontSize:14}}>Dostępna aktualizacja v{update.version}</Text>
      <Text style={{color:'#d5e2f2',fontSize:12,marginTop:4}}>Pobierz APK. Po pobraniu otwórz plik i zatwierdź instalację w Androidzie.</Text>
      <View style={{flexDirection:'row',alignItems:'center',marginTop:10}}>
        <TouchableOpacity
          accessibilityRole="button"
          style={{backgroundColor:'#4f8cff',paddingVertical:9,paddingHorizontal:14,borderRadius:8,marginRight:8}}
          onPress={() => Linking.openURL(update.url).catch(() => Alert.alert('Aktualizacja','Nie udało się otworzyć pobierania APK.'))}
        >
          <Text style={{color:'#fff',fontWeight:'800'}}>POBIERZ APK</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={{padding:9}} onPress={onDismiss}>
          <Text style={{color:'#cbd5e1',fontWeight:'700'}}>Później</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const [customPeople,setCustomPeople] = useState({});
  const PEOPLE = useMemo(()=>({...DEFAULT_PEOPLE,...customPeople}),[customPeople]);
  const PERSON_KEYS = Object.keys(PEOPLE);
  const ACTIVE_PERSON_KEYS = PERSON_KEYS.filter(key=>!customPeople[key]?.archived);
  const [employeeEditor,setEmployeeEditor] = useState(null);
  const [employeeNameDraft,setEmployeeNameDraft] = useState('');
  const [ready,setReady] = useState(false);
  const [tab,setTabState] = useState('grafik');
  const tabScopeRef=useRef({value:'grafik'}),[tabEpoch,setTabEpoch]=useState(0);
  const setTab=next=>{
    if(tabScopeRef.current.value!==next){tabScopeRef.current={value:next};setTabEpoch(n=>n+1);}
    setTabState(next);
  };
  // Retain a physical fleet read across Teraz unmount/remount, not its data.
  const fleetSlotRef=useRef(null);
  // Distinct slot: administrative roster reads never share Teraz transport.
  const adminRosterSlotRef=useRef(null);
  const [showScheduleControls,setShowScheduleControls] = useState(false);
  const [appUpdate,setAppUpdate] = useState(null);
  const [updateCheckBusy,setUpdateCheckBusy] = useState(false);
  const [updateCheckMessage,setUpdateCheckMessage] = useState('');
  const checkForAppUpdateNow = async () => {
    if (Platform.OS !== 'android') return;
    setUpdateCheckBusy(true);
    setUpdateCheckMessage('');
    try {
      const response=await fetch('https://api.github.com/repos/gry17051997-commits/GrafikPracyApp/releases/latest',{
        headers:{Accept:'application/vnd.github+json'}
      });
      if(!response.ok) throw new Error('GitHub HTTP '+response.status);
      const release=await response.json();
      const version=String(release.tag_name||'').replace(/^v/i,'');
      const apk=(release.assets||[]).find(asset=>/\.apk$/i.test(asset.name||''));
      if(!version||!apk?.browser_download_url) throw new Error('Brak pliku APK w najnowszym wydaniu.');
      await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY,String(Date.now()));
      if(isNewerAppVersion(version,APP_VERSION)){
        setAppUpdate({version,url:apk.browser_download_url});
        setUpdateCheckMessage('Znaleziono aktualizację v'+version+'.');
      }else{
        setAppUpdate(null);
        setUpdateCheckMessage('Masz najnowszą wersję aplikacji ('+APP_VERSION+').');
      }
    }catch(error){
      setUpdateCheckMessage('Nie udało się sprawdzić aktualizacji. Spróbuj ponownie za chwilę.');
    }finally{
      setUpdateCheckBusy(false);
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    let cancelled = false;
    const checkForAppUpdate = async (force = false) => {
      try {
        const lastCheck = Number(await AsyncStorage.getItem(APP_UPDATE_CHECK_KEY) || 0);
        if (!force && lastCheck && Date.now() - lastCheck < APP_UPDATE_CHECK_INTERVAL) return;
        const response = await fetch('https://api.github.com/repos/gry17051997-commits/GrafikPracyApp/releases/latest', {
          headers: {Accept:'application/vnd.github+json'}
        });
        if (!response.ok) return;
        const release = await response.json();
        const version = String(release.tag_name || '').replace(/^v/i, '');
        const apk = (release.assets || []).find(asset => /\.apk$/i.test(asset.name || ''));
        if (!version || !apk || !apk.browser_download_url) return;
        await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY, String(Date.now()));
        if (!cancelled && isNewerAppVersion(version, APP_VERSION)) {
          setAppUpdate({version, url:apk.browser_download_url});
        }
      } catch (error) {
        // Brak internetu lub chwilowa niedostępność GitHub nie blokuje aplikacji.
      }
    };
    checkForAppUpdate();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') checkForAppUpdate(true);
    });
    return () => {
      cancelled = true;
      subscription?.remove?.();
    };
  }, []);

  const [hours,setHours] = useState(10);
  const [rotation,setRotation] = useState('P');
  const [warehouse,setWarehouse] = useState('PNT B');
  const [weekStart,setWeekStartState] = useState(monday(new Date()));
  const swapWeekRef=useRef(iso(weekStart)),swapWeekEpochRef=useRef(0);
  const setWeekStart=next=>{
    const key=iso(next);
    if(swapWeekRef.current!==key){swapWeekRef.current=key;swapWeekEpochRef.current++;}
    setWeekStartState(next);
  };
  const [scheduleRangeSelection,setScheduleRangeSelection] = useState(null);
  const rangeAuthRef=useRef(null);
  const rangeLogoutPendingRef=useRef(0);
  const [rangeLogoutPending,setRangeLogoutPending]=useState(false);
  const [weekConfigs,setWeekConfigs] = useState({});
  const [autoGenerateWeeks,setAutoGenerateWeeks] = useState(false);
  const [allow24h,setAllow24h] = useState(false);
  const [weekSetup,setWeekSetup] = useState(null);
  const [dismissedWeekSetupKey,setDismissedWeekSetupKey] = useState('');
  const [weekSetupHours,setWeekSetupHours] = useState(10);
  const [weekSetupRotation,setWeekSetupRotation] = useState('P');
  const [weekSetupWarehouse,setWeekSetupWarehouse] = useState('PNT B');
  const [weeks,setWeeks] = useState({});
  const [times,setTimes] = useState(DEFAULT_TIMES[10]);
  const [weekTimesDraft,setWeekTimesDraft] = useState({...DEFAULT_TIMES[10]});
  const [edit,setEdit] = useState(null);
  const [editShiftTimesDraft,setEditShiftTimesDraft] = useState({start:'',end:''});
  const [help,setHelp] = useState(false);
  const [pinModal,setPinModal] = useState(false);
  const [pin,setPin] = useState('');
  const [pinEntry,setPinEntry] = useState('');
  const [pinEnabled,setPinEnabled] = useState(false);
  const [backupModal,setBackupModal] = useState(false);
  const [backupText,setBackupText] = useState('');
  const [dark,setDark] = useState(true);
  const [personColors,setPersonColors] = useState({P:DEFAULT_PEOPLE.P.color,M:DEFAULT_PEOPLE.M.color,L:DEFAULT_PEOPLE.L.color});
  const [colorPerson,setColorPerson] = useState(null);
  const [summaryPerson,setSummaryPerson] = useState('all');
  const [viewMode,setViewMode] = useState('table');
  const [viewTemplates,setViewTemplates] = useState({table:'classic',list:'simple',cards:'calendar'});
  const [viewPrefsLoaded,setViewPrefsLoaded] = useState(false);
  const [templateDialog,setTemplateDialog] = useState(false);
  const [templateMode,setTemplateMode] = useState('table');
  const [templateDraft,setTemplateDraft] = useState({table:'classic',list:'simple',cards:'calendar',summary:'classic'});
  const [summaryTemplate,setSummaryTemplate] = useState('classic');
  const [exportModal,setExportModal] = useState(false);
  const [scheduleExportWarning,setScheduleExportWarning] = useState('');
  const scheduleExportOwnerRef = useRef(null);
  const summaryWeekConfirmationRef=useRef(null);
  const [,setSummaryWeekConfirmationTick]=useState(0);
  const exportSettingsRef = useRef(null);
  const exportSessionRef = useRef(null);
  const scheduleExportGuardRef = useRef(null);
  const [layerSnapshotText,setLayerSnapshotText]=useState(null);
  const layerSnapshotRef=useRef(null);
  const layerExportStateRef=useRef(null);
  const receiveLayerSnapshot=useCallback(value=>{layerSnapshotRef.current=value;setLayerSnapshotText(value);},[]);
  const [weeklySummaryAutoSharePending,setWeeklySummaryAutoSharePending] = useState(false);
  const [weeklySummaryOverride,setWeeklySummaryOverride] = useState(null);
  const [weeklySummaryDateDraft,setWeeklySummaryDateDraft] = useState(() => {
    const next = new Date();
    next.setDate(next.getDate() + ((7 - next.getDay()) % 7 || 7));
    return `${next.getFullYear()}-${String(next.getMonth()+1).padStart(2,'0')}-${String(next.getDate()).padStart(2,'0')}`;
  });
  const [weeklySummaryTimeDraft,setWeeklySummaryTimeDraft] = useState('20:00');
  const weeklySummaryAutoShareStartedRef = useRef(false);
  const exportRef = useRef(null);
  const scheduleGraphicRef = useRef(null);
  const ownerOverlayIntent=useCallback((owner,active)=>{
    const prior=layerExportStateRef.ownerOverlayCapture??{owner:null,generation:0};
    if(active&&prior.owner!==owner)layerExportStateRef.ownerOverlayCapture={owner,generation:prior.generation+1};
    else if(!active&&prior.owner===owner)layerExportStateRef.ownerOverlayCapture={owner:null,generation:prior.generation+1};
  },[]);
  const summaryExportRef = useRef(null);
  const cloudApplying = useRef(false);
  const cloudUpdatedAtRef = useRef(null);
  const cloudDirtyRef = useRef(false);
  const scheduleHydratedRef = useRef(false);
  const legacyMigrationRef = useRef(false);
  const cloudUpdatedAtByWeekRef = useRef({});
  const remoteShiftMapByWeekRef = useRef({});
  const committedRevisionByWeekRef=useRef({});
  const remoteWeekConfigByWeekRef = useRef({});
  const localDirtyShiftKeysRef = useRef({});
  const localDirtyWeekConfigRef = useRef({});
  const weeksRef = useRef({});
  const durationContextRef=useRef(null);
  const [durationRepairDraft,setDurationRepairDraft]=useState(null);
  const localSaveQueueRef = useRef(Promise.resolve());
  const legacyScheduleCacheRef=useRef(null);
  const cloudSettingsApplyingRef = useRef(false);
  const cloudSettingsDirtyRef = useRef(false);
  const cloudSettingsDirtyTrackingStartedRef = useRef(false);
  const cloudSettingsLocalKeyRef = useRef(null);
  const cloudSettingsReadRefreshRef = useRef(null);
  const cloudSettingsConflictRef = useRef(false);
  const settingsHydratedRef = useRef(false);
  const cloudSettingsRevisionRef = useRef(0);
  const remoteSettingsRevisionRef = useRef(null);
  const cloudSettingsSaveTimerRef = useRef(null);
  const cloudSettingsRetryAttemptRef = useRef(0);
  weeksRef.current = weeks;
  const [cloudUser,setCloudUserState] = useState(null);
  const [cloudRole,setCloudRoleState] = useState('employee');
  const cloudRoleRef=useRef(cloudRole);
  const [cloudReady,setCloudReadyState] = useState(!CENTRAL_API_ENABLED);
  const cloudReadyRef=useRef(cloudReady);
  const setCloudReady=next=>{cloudReadyRef.current=next;setCloudReadyState(next);};
  const [authEmail,setAuthEmail] = useState('');
  const [authPassword,setAuthPassword] = useState('');
  const [authBusy,setAuthBusy] = useState(false);
  const authBusyRef=useRef(false);
  const [cloudError,setCloudError] = useState('');
  const [localStorageError,setLocalStorageError] = useState('');
  const [cloudSettingsReady,setCloudSettingsReady] = useState(false);
  const [cloudSettingsSnapshotTick,setCloudSettingsSnapshotTick] = useState(0);
  const [cloudSettingsRetryTick,setCloudSettingsRetryTick] = useState(0);
  const [rememberLogin,setRememberLogin] = useState(true);
  const [reportsEnabled,setReportsEnabled] = useState(true);
  const [vehicleRegistration,setVehicleRegistration] = useState('');
  const [reportGroupLink,setReportGroupLink] = useState('');
  const [reportModal,setReportModal] = useState(false);
  const [reportAlarm,setReportAlarm] = useState(false);
  const [reportStatus,setReportStatus] = useState('Czekam na załadunek');
  const [reportWarehouse,setReportWarehouse] = useState('PNT B');
  const [reportFromWarehouse,setReportFromWarehouse] = useState('PNT B');
  const [reportToWarehouse,setReportToWarehouse] = useState('ECE');
  const [reportRamp,setReportRamp] = useState('');
  const [reportDuration,setReportDuration] = useState('10 min');
  const [reportLoaded,setReportLoaded] = useState('załadowany');
  const [reportBusy,setReportBusy] = useState(false);
  const [reportHistory,setReportHistory] = useState([]);
  const reportStatusRef = useRef(reportStatus);
  const handledReportNotificationRef = useRef(null);
  const [warehouseGeo,setWarehouseGeo] = useState({});
  const warehouseGeoCloudReadyRef = useRef(false);
  const warehouseGeoCloudApplyingRef = useRef(false);
  const warehouseGeoCloudSaveTimerRef = useRef(null);
  const [locationTracking,setLocationTracking] = useState(false);
  const [locationDiagnostics,setLocationDiagnostics] = useState({});
  const [locationBusy,setLocationBusy] = useState(false);
  const [locationDeviceToken,setLocationDeviceTokenState] = useState('');
  const locationConfigLoaded = useRef(false);
  const [cloudUpdated,setCloudUpdated] = useState(false);
  const [scheduleConfirmation,setScheduleConfirmation] = useState('');
  const [mainBlock,setMainBlock]=useState(''),[mainWriteBusy,setMainWriteBusy]=useState(false);
  const mainWriteLockRef=useRef(false),autoAttemptRef=useRef(new Set());
  const [settingsConfirmation,setSettingsConfirmation] = useState('');
  const [sharePerson,setSharePerson] = useState('all');
  const [shareFormat,setShareFormat] = useState('table');
  const [conditionModal,setConditionModal] = useState(false);
  const [conditions,setConditions] = useState([]);
  const [recoveryBalances,setRecoveryBalances] = useState({P:0,M:0,L:0});
  const [recoveryLedger,setRecoveryLedger] = useState([]);
  const recoveryConfirmLockRef = useRef({});
  const [conditionPerson,setConditionPerson] = useState('P');
  const [conditionType,setConditionType] = useState('must');
  const [conditionDay,setConditionDay] = useState(0);
  const [conditionShift,setConditionShift] = useState(1);
  const [conditionValue,setConditionValue] = useState('');
  const [offModal,setOffModal] = useState(null);
  const [offSaveBusy,setOffSaveBusy] = useState(false);
  const offSaveLockRef=useRef(false);
  const currentCloudUidRef=useRef(null);
  currentCloudUidRef.current=cloudUser?.uid||null;
  const [offMode,setOffMode] = useState('plain');
  const [offReplacement,setOffReplacement] = useState('');
  const [recoveryCorrection,setRecoveryCorrection] = useState(null);
  const [recoveryCorrectionValue,setRecoveryCorrectionValue] = useState('1');
  const [recoveryCorrectionReason,setRecoveryCorrectionReason] = useState('');
  const [swapModal,setSwapModalState] = useState(null);
  const [swapBusy,setSwapBusy]=useState(false),[swapError,setSwapError]=useState(''),[swapNotice,setSwapNotice]=useState(null);
  const swapModalRef=useRef(null),swapSubmitRef=useRef(null);
  const [swapTarget,setSwapTarget] = useState('');
  const [swapTargetDay,setSwapTargetDay] = useState(0);
  const [swapTargetShift,setSwapTargetShift] = useState(1);
  const [proposals,setProposals] = useState([]);
  const [myPerson,setMyPerson] = useState('P');
  const [guestMode,setGuestModeState] = useState(false);
  const guestModeRef=useRef(guestMode);

  const readOnly = guestMode || (CENTRAL_API_ENABLED && !!cloudUser && cloudRole !== 'admin');
  const personalAccess = CENTRAL_API_ENABLED && cloudReady && !guestMode && !!cloudUser?.uid && !cloudUser?.disabled;
  const canViewKamag = personalAccess && cloudUser.role==='admin' && cloudRole==='admin';
  const canViewAvailability = personalAccess && cloudUser.role==='employee' && cloudRole==='employee' && !!cloudUser.personKey;
  const canViewMine=canViewKamag||canViewAvailability;
  useEffect(()=>setScheduleRangeSelection(null),[canViewMine,cloudUser?.uid,cloudRole,guestMode,cloudUser?.personKey]);
  useEffect(()=>{if(!canViewMine&&tab==='moje')setTab('grafik');},[canViewMine,tab]);

  const wkKey = iso(weekStart);
  const swapWeekEpoch=swapWeekEpochRef.current;
  const DEFAULT_BUSINESS_CONDITIONS = [
    {id:'default-sunday-l-1',type:'must',person:'L',dayIndex:6,shift:1,source:'business-default'},
    {id:'default-sunday-l-2',type:'must',person:'L',dayIndex:6,shift:2,source:'business-default'}
  ];
  const emptyWeek = wh => generateWeek(rotation,wh).map(d=>({...d,shifts:d.shifts.map(s=>({...s,person:null,manual:false,locked:false}))}));
  useEffect(()=>{
    if(!ready || !autoGenerateWeeks || cloudRole!=='admin' || readOnly) return;
    const base=monday(weekStart);
    const baseKey=iso(base);
    const baseCfg=weekConfigs[baseKey]||{hours,rotation,warehouse,times};
    const keys=Array.from({length:4},(_,i)=>iso(addDays(base,(i+1)*7)));
    const plan=planAutomaticWeeks({keys,weeks,configs:weekConfigs,baseKey,baseConfig:{...baseCfg,rotation:baseCfg.rotation||rotation,warehouse:baseCfg.warehouse||warehouse},defaults:DEFAULT_TIMES});
    if(!plan.ok){setCloudError('Generator wstrzymany: niepotwierdzony lub niespójny system godzinowy w tygodniu '+plan.weekId+'.');return;}
    if(Object.keys(plan.additions).length){
      if(CENTRAL_API_ENABLED){
        if(!canViewKamag||!cloudSettingsReady||mainWriteLockRef.current||scheduleExportOwnerRef.current!==cloudUser.uid)return;
        const key=Object.keys(plan.additions).find(k=>!autoAttemptRef.current.has(cloudUser.uid+':'+k));
        if(key){const cfg=weekConfigs[key]||plan.nextConfigs[key];autoAttemptRef.current.add(cloudUser.uid+':'+key);commitMainWeek(key,plan.additions[key],{...cfg,times:cfg.times??DEFAULT_TIMES[cfg.hours]});}
        return;
      }
      setWeeks(prev=>{const next={...prev};Object.keys(plan.additions).forEach(k=>{if(!next[k])next[k]=plan.additions[k];});return next;});
      setWeekConfigs(prev=>{const next={...prev};Object.keys(plan.nextConfigs).forEach(k=>{if(!next[k])next[k]=plan.nextConfigs[k];});return next;});
    }
  },[ready,autoGenerateWeeks,cloudRole,readOnly,weekStart,weeks,weekConfigs,hours,rotation,warehouse,times,mainWriteBusy]);

  const clearCurrentWeek = () => {
    if (readOnly) return;
    Alert.alert('Wyczyść tydzień','Usunąć wszystkich pracowników z całego aktualnie wyświetlanego tygodnia?', [
      {text:'Anuluj',style:'cancel'},
      {text:'Wyczyść cały tydzień',style:'destructive',onPress:()=>{
        const wh=weekConfigs[wkKey]?.warehouse || warehouse;
        setWeek(emptyWeek(wh));
      }}
    ]);
  };

  const clearWholeWeekShift = shiftNumber => {
    if (readOnly) return;
    const label = shiftNumber === 1 ? 'pierwszej' : 'drugiej';
    Alert.alert(
      'Wyczyść zmianę',
      'Usunąć wszystkich pracowników z ' + label + ' zmiany we wszystkich dniach aktualnego tygodnia?',
      [
        {text:'Anuluj',style:'cancel'},
        {text:'Wyczyść zmianę',style:'destructive',onPress:()=>{
          setWeek(next=>{
            next.forEach(day=>{
              const index = shiftNumber - 1;
              if (day.shifts?.[index]) {
                day.shifts[index] = {
                  ...day.shifts[index],
                  person:null,
                  manual:false,
                  locked:false
                };
              }
            });
            return next;
          });
        }}
      ]
    );
  };
  const currentWeekConfig = weekConfigs[wkKey] || {};
  const currentWeekHours = currentWeekConfig.hours || hours;
  const currentWeekTimes = currentWeekConfig.times || DEFAULT_TIMES[currentWeekHours] || times;
  const currentWeekWarehouse = currentWeekConfig.warehouse || warehouse;
  const currentWeek = weeks[wkKey] || emptyWeek(currentWeekWarehouse);
  const weekPlanValidation=validateWeekPlan({config:currentWeekConfig,week:currentWeek,hours:currentWeekHours,times:currentWeekTimes});

  useEffect(() => {
    setWeekTimesDraft({...currentWeekTimes});
  },[wkKey,currentWeekHours,currentWeekTimes.s1,currentWeekTimes.e1,currentWeekTimes.s2,currentWeekTimes.e2]);
  const personColor = k => personColors[k] || PEOPLE[k]?.color || '#64748b';

  const openEmployeeEditor = key => {
    setEmployeeEditor(key || 'new');
    setEmployeeNameDraft(key ? (PEOPLE[key]?.name || '') : '');
  };
  const saveEmployee = () => {
    const name=employeeNameDraft.trim().replace(/\s+/g,' ');
    if(name.length<2 || name.length>60){Alert.alert('Pracownik','Wpisz imię i nazwisko (2–60 znaków).');return;}
    if(employeeEditor==='new'){
      const key='E_'+Date.now().toString(36);
      const color=COLOR_PALETTE[(PERSON_KEYS.length+5)%COLOR_PALETTE.length];
      setCustomPeople(prev=>({...prev,[key]:{name}}));
      setPersonColors(prev=>({...prev,[key]:color}));
      setRecoveryBalances(prev=>({...prev,[key]:0}));
    }else{
      setCustomPeople(prev=>({...prev,[employeeEditor]:{...(prev[employeeEditor]||{}),name}}));
    }
    setEmployeeEditor(null);
    setEmployeeNameDraft('');
  };
  const archiveEmployee = key => {
    if(!String(key).startsWith('E_')){Alert.alert('Pracownik','Pracowników bazowych nie można archiwizować.');return;}
    const archived=!!customPeople[key]?.archived;
    Alert.alert(archived?'Przywrócić pracownika?':'Zarchiwizować pracownika?',PEOPLE[key]?.name||key,[
      {text:'Anuluj',style:'cancel'},
      {text:archived?'PRZYWRÓĆ':'ARCHIWIZUJ',onPress:()=>{
        setCustomPeople(prev=>({...prev,[key]:{...(prev[key]||{}),archived:!archived}}));
      }}
    ]);
  };
  const isTodayDay = di => iso(addDays(weekStart,di)) === iso(new Date());
  const occupiedShifts = currentWeek.reduce((sum,d)=>sum + (d.shifts || []).filter(s=>s.person).length,0);
  const freeShifts = Math.max(0,14 - occupiedShifts);
  const getWeeklySummaryLines = () => {
    const counts = {};
    currentWeek.forEach(day => (day?.shifts || []).forEach(shift => {
      if (shift?.person) counts[shift.person]=(counts[shift.person] || 0)+1;
    }));
    const pluralizeShifts = count => {
      const lastTwo=count%100, last=count%10;
      if(count===1) return 'zmiana';
      if(last>=2 && last<=4 && !(lastTwo>=12 && lastTwo<=14)) return 'zmiany';
      return 'zmian';
    };
    return Object.keys(PEOPLE)
      .filter(key => (counts[key] || 0)>0)
      .map(key => ({key,name:PEOPLE[key].name,count:counts[key],label:`${PEOPLE[key].name} - ${counts[key]} ${pluralizeShifts(counts[key])}`}));
  };
  const openTemplateDialog = () => { setTemplateDraft({...viewTemplates,summary:summaryTemplate}); setTemplateMode(viewMode); setTemplateDialog(true); };

  useEffect(() => {
    (async() => {
      try {
        const raw = (await AsyncStorage.getItem(KEY)) || (await AsyncStorage.getItem(LEGACY_KEY));
        if (raw) {
          const data = JSON.parse(raw);
          setHours(data.hours || 10);
          setRotation(data.rotation || 'P');
          setWarehouse(data.warehouse || 'PNT B');
          if(!CENTRAL_API_ENABLED){setWeeks(data.weeks || {});setWeekConfigs(data.weekConfigs || {});}
          else legacyScheduleCacheRef.current={weeks:data.weeks||{},weekConfigs:data.weekConfigs||{},cloudPending:data.cloudPending===true};
          setAutoGenerateWeeks(!!data.autoGenerateWeeks);
          setAllow24h(!!data.allow24h);
          setPin(data.pin || '');
          setPinEnabled(!!data.pinEnabled);
          setDark(data.dark !== false);
           const savedPeople=data.customPeople && typeof data.customPeople==='object' ? data.customPeople : {};
           setCustomPeople(savedPeople);
           const savedPersonKeys=Object.keys({...DEFAULT_PEOPLE,...savedPeople});
           setPersonColors({...{P:DEFAULT_PEOPLE.P.color,M:DEFAULT_PEOPLE.M.color,L:DEFAULT_PEOPLE.L.color},...(data.personColors || {})});
          const savedConditions = Array.isArray(data.conditions) ? data.conditions : [];
          const hasSundayL1 = savedConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===1);
          const hasSundayL2 = savedConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===2);
          setConditions([
            ...(hasSundayL1 ? [] : [DEFAULT_BUSINESS_CONDITIONS[0]]),
            ...(hasSundayL2 ? [] : [DEFAULT_BUSINESS_CONDITIONS[1]]),
            ...savedConditions
          ]);
          setRecoveryBalances(normalizeRecoveryBalances(data.recoveryBalances,savedPersonKeys));
           setRecoveryLedger(normalizeRecoveryLedger(data.recoveryLedger,savedPersonKeys));
          setProposals(data.proposals || []);
          setMyPerson(PERSON_KEYS.includes(data.myPerson) && !savedPeople[data.myPerson]?.archived ? data.myPerson : 'P');
          setVehicleRegistration(data.vehicleRegistration || '');
          setReportGroupLink(data.reportGroupLink || '');
          setReportsEnabled(data.reportsEnabled !== false);
          setReportHistory(data.reportHistory || []);
          setWarehouseGeo(data.warehouseGeo || {});
          const h = data.hours || 10;
          setTimes(data.times?.[h] || DEFAULT_TIMES[h]);
          cloudDirtyRef.current = !CENTRAL_API_ENABLED && data.cloudPending === true;
          cloudUpdatedAtRef.current = data.cloudBaseUpdatedAt ?? null;
        }
      } catch(e) {
        console.log(e);
      } finally {
        scheduleHydratedRef.current = true;
        setReady(true);
      }
    })();
  },[]);


  useEffect(() => {
    if (!ready) return;
    let active = true;
    AsyncStorage.getItem(VIEW_PREFS_KEY).then(raw => {
      if (!active) return;
      if (raw) try { const saved=JSON.parse(raw); if(['table','list','cards'].includes(saved.viewMode))setViewMode(saved.viewMode); if(saved.templates&&typeof saved.templates==='object')setViewTemplates({table:VIEW_TEMPLATE_OPTIONS.table.some(x=>x.id===saved.templates.table)?saved.templates.table:'classic',list:VIEW_TEMPLATE_OPTIONS.list.some(x=>x.id===saved.templates.list)?saved.templates.list:'simple',cards:VIEW_TEMPLATE_OPTIONS.cards.some(x=>x.id===saved.templates.cards)?saved.templates.cards:'calendar'}); if(VIEW_TEMPLATE_OPTIONS.summary.some(x=>x.id===saved.summaryTemplate))setSummaryTemplate(saved.summaryTemplate); } catch(error) { console.warn('Nie udało się odczytać ustawień widoku grafiku:',error); }
      setViewPrefsLoaded(true);
    }).catch(error=>{console.warn('Nie udało się odczytać ustawień widoku grafiku:',error);setViewPrefsLoaded(true);});
    return()=>{active=false;};
  },[ready]);
  useEffect(()=>{if(viewPrefsLoaded)AsyncStorage.setItem(VIEW_PREFS_KEY,JSON.stringify({viewMode,templates:viewTemplates,summaryTemplate})).catch(error=>console.warn('Nie udało się zapisać ustawień widoku grafiku:',error));},[viewPrefsLoaded,viewMode,viewTemplates,summaryTemplate]);

  useEffect(() => {
    if (!ready) return;
    const data = {hours,rotation,warehouse,weeks,weekConfigs,customPeople,autoGenerateWeeks,allow24h,pin,pinEnabled,dark,vehicleRegistration,reportGroupLink,reportsEnabled,warehouseGeo,reportHistory,recoveryBalances,recoveryLedger,cloudPending:cloudDirtyRef.current,cloudBaseUpdatedAt:cloudUpdatedAtRef.current,times:{
      8: DEFAULT_TIMES[8],
      10: DEFAULT_TIMES[10],
      12: DEFAULT_TIMES[12],
      [hours]: times
    },personColors,conditions,proposals,myPerson};
    const quarantined=CENTRAL_API_ENABLED&&scheduleExportOwnerRef.current!==currentCloudUidRef.current?legacyScheduleCacheRef.current:null;
    const offlineCache=CENTRAL_API_ENABLED&&!scheduleExportOwnerRef.current?legacyScheduleCacheRef.current:quarantined;
    // Preserve pre-upgrade disk cache until an authenticated snapshot replaces it; never render or replay it.
    const persisted=offlineCache?{...data,...offlineCache}:data;
    localSaveQueueRef.current = localSaveQueueRef.current
      .then(() => AsyncStorage.setItem(KEY,JSON.stringify(persisted)))
      .then(() => setLocalStorageError(''))
      .catch(error => {
        console.error('Nie udało się zapisać lokalnego grafiku:', error);
        setLocalStorageError('Nie udało się zapisać grafiku na tym urządzeniu.');
      });
  },[ready,hours,rotation,warehouse,weeks,weekConfigs,customPeople,autoGenerateWeeks,allow24h,pin,pinEnabled,dark,times,personColors,vehicleRegistration,reportGroupLink,reportsEnabled,reportHistory,myPerson,conditions,proposals,warehouseGeo,recoveryBalances,recoveryLedger]);

  const normalizeVehicleAssignment = value => String(value || '').trim().toUpperCase();

  const syncLocatorGpsFromCentralAssignment = async assigned => {
    const normalizedAssigned = normalizeVehicleAssignment(assigned);
    const local = await getVehicleLocationConfig();
    const localAssigned = normalizeVehicleAssignment(local.registration || local.vehicleId);
    if (!normalizedAssigned) {
      if (local.enabled === true) await stopVehicleLocationTracking();
      setVehicleRegistration('');
      setLocationTracking(false);
      return;
    }
    setVehicleRegistration(normalizedAssigned);
    if (localAssigned !== normalizedAssigned && local.enabled === true) {
      await stopVehicleLocationTracking();
      setLocationTracking(false);
      const restarted = await startVehicleLocationTracking({vehicleId:normalizedAssigned,registration:normalizedAssigned});
      setLocationTracking(restarted.ok===true);
      if (!restarted.ok && restarted.reason!=='app-not-active') setCloudError('Nie udało się przełączyć nadajnika GPS. Kod: '+(restarted.reason||'unknown'));
      return;
    }
    if (local.enabled === true) {
      const result=await ensureVehicleLocationTracking();
      setLocationTracking(result.ok===true);
    }
  };

  useEffect(() => {
    if (!ready || Platform.OS === 'web' || cloudRole !== 'locator') return;
    let mounted=true;
    const refresh=async()=>{
      try{
        const c=await getVehicleLocationConfig();
        if(!mounted)return;
        await syncLocatorGpsFromCentralAssignment(c.registration||c.vehicleId||'');
        const diagnostics=await getLocationDiagnostics();
        if(mounted)setLocationDiagnostics(diagnostics);
      }catch(e){if(mounted)setLocationTracking(false);}
    };
    refresh();
    const timer=setInterval(refresh,5000);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')refresh();});
    return()=>{mounted=false;clearInterval(timer);sub?.remove?.();};
  },[ready,cloudRole]);
  useEffect(() => {
    let mounted=true;
    (async()=>{
      try{
        const user=await apiMe();
        if(!mounted)return;
        setCloudUser(user||null);
        setCloudRole(user?.role==='admin'?'admin':user?.role==='locator'?'locator':'employee');
        setGuestMode(false);
        setCloudError('');
      }catch{
        if(!mounted)return;
        setCloudUser(null);
        setCloudRole('employee');
      }finally{
        if(mounted)setCloudReady(true);
      }
    })();
    return()=>{mounted=false;};
  },[]);
  useEffect(() => {
    if (!ready) return;
    getLocationDeviceToken().then(v=>setLocationDeviceTokenState(v||'')).catch(()=>{});
    AsyncStorage.getItem(REPORT_HISTORY_KEY).then(raw => { if (raw) setReportHistory(JSON.parse(raw)); }).catch(()=>{});
  },[ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(REPORT_HISTORY_KEY,JSON.stringify(reportHistory.slice(0,100))).catch(()=>{});
  },[ready,reportHistory]);


  // Four global read-only subscriptions have their own scope; retiring a
  // report or changing a visible tab is not a reason to reset this scope.
  const globalReadScopeRef=useRef(null);
  const [globalReadEpoch,setGlobalReadEpoch]=useState(0);
  const retireGlobalReads=()=>{globalReadScopeRef.current=null;setGlobalReadEpoch(value=>value+1);};
  if(!globalReadScopeRef.current||globalReadScopeRef.current.user!==cloudUser||globalReadScopeRef.current.role!==cloudRole||globalReadScopeRef.current.guest!==guestMode)
    globalReadScopeRef.current={user:cloudUser,role:cloudRole,guest:guestMode};
  const globalReadScope=globalReadScopeRef.current;
  const globalReadCurrent=()=>globalReadScopeRef.current===globalReadScope&&!rangeLogoutPendingRef.current;
  const globalReadGeneration=()=>rangeLogoutPendingRef.globalReadGeneration??0;

  // A fresh object retires callbacks from the previous report scope before
  // its React cleanup, including A→B→A even when A is the same user object.
  const reportReadScopeRef=useRef(null);
  const reportIdentityFor=user=>user?JSON.stringify([user.uid??null,user.role??null,user.personKey??null,user.disabled===true]):null;
  const reportIdentity=reportIdentityFor(cloudUser);
  const reportIdentityRef=useRef(reportIdentity);
  const [reportReadEpoch,setReportReadEpoch]=useState(0);
  // Preserve the existing auth setter; only report admissions retire
  // synchronously on a real identity transition. A report-only epoch also
  // handles batched A→B→A when the final user object has not changed.
  const setCloudUser=next=>{
    retireGlobalReads();
    const identity=reportIdentityFor(next);
    if(reportIdentityRef.current!==identity){
      reportIdentityRef.current=identity;reportReadScopeRef.current=null;
      reportIdentityRef.durationGeneration=(reportIdentityRef.durationGeneration??0)+1;
      reportIdentityRef.durationRetire?.();
      setReportReadEpoch(value=>value+1);
    }
    setCloudUserState(next);
  };
  const setCloudRole=next=>{
    if(cloudRoleRef.current!==next){retireGlobalReads();cloudRoleRef.current=next;reportIdentityRef.durationGeneration=(reportIdentityRef.durationGeneration??0)+1;reportIdentityRef.durationRetire?.();}
    setCloudRoleState(next);
  };
  const setGuestMode=next=>{
    if(guestModeRef.current!==next){retireGlobalReads();guestModeRef.current=next;reportIdentityRef.durationGeneration=(reportIdentityRef.durationGeneration??0)+1;reportIdentityRef.durationRetire?.();}
    setGuestModeState(next);
  };
  if(!reportReadScopeRef.current||reportReadScopeRef.current.user!==cloudUser||reportReadScopeRef.current.role!==cloudRole)
    reportReadScopeRef.current={user:cloudUser,role:cloudRole};
  const reportReadScope=reportReadScopeRef.current;
  // Shared lifecycle notification retires only the pending duration review.
  const retireDurationReview=()=>{durationContextRef.current=null;setDurationRepairDraft(null);};
  reportIdentityRef.durationRetire=retireDurationReview;
  rangeLogoutPendingRef.durationRetire=retireDurationReview;
  durationContextRef.current=advanceDurationConfirmationContext(durationContextRef.current,{key:wkKey,uid:cloudUser?.uid||null,session:exportSessionRef.current,readOnly,week:currentWeek,config:weekConfigs[wkKey]||null,remoteConfig:remoteWeekConfigByWeekRef.current[wkKey]||null,remoteMap:remoteShiftMapByWeekRef.current[wkKey]||{},revision:committedRevisionByWeekRef.current[wkKey]??null,authGeneration:reportIdentityRef.durationGeneration??0,logoutGeneration:rangeLogoutPendingRef.durationGeneration??0});
  const durationRepairVisible=durationRepairDraft?.authorize()===true;
  useEffect(()=>{
    if(durationRepairDraft&&!durationRepairVisible)setDurationRepairDraft(current=>current===durationRepairDraft?null:current);
  },[durationRepairDraft,durationRepairVisible]);
  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser) return;
    let active=true;
    const current=()=>active&&reportReadScopeRef.current===reportReadScope&&reportIdentityRef.current===reportIdentity&&!rangeLogoutPendingRef.current;
    const q = cloudRole === 'admin'
      ? query(collection(db,'whatsappReports'), orderBy('createdAt','desc'), limit(100))
      : query(collection(db,'whatsappReports'), where('uid','==',cloudUser.uid), limit(50));
    const unsub = onSnapshot(q, {reportReadSingleFlight:true,reportScopeCurrent:current}, snap => {
      if(!current())return;
      const rows=snap.docs.map(d=>({id:d.id,...d.data()}));
      rows.sort((a,b)=>timestampMillis(b.createdAt)-timestampMillis(a.createdAt));
      setReportHistory(rows);
    }, err => {if(current())setCloudError('Brak dostępu do raportów WhatsApp. Kod: ' + (err?.code || 'unknown'));});
    return()=>{active=false;unsub();};
  },[cloudUser,cloudRole,reportReadEpoch]);



  const shiftMapToWeek = (shiftMap, fallbackWeek, weekKey) => {
    const base = cloneWeek(fallbackWeek || []);
    if (!shiftMap || typeof shiftMap !== 'object') return base;
    base.forEach((day, di) => {
      day.shifts = (day.shifts || []).map((fallbackShift, si) => {
        const date = weekDateKey(weekKey, di);
        const key = `shift_${date}_${si + 1}`;
        return shiftMap[key] ? {...fallbackShift, ...shiftMap[key], id:fallbackShift.id || `${di}-${si+1}`, shift:si+1} : fallbackShift;
      });
    });
    return base;
  };

  const weekToShiftMap = (week, weekKey) => {
    const map = {};
    (week || []).forEach((day, di) => {
      (day.shifts || []).forEach((shift, si) => {
        const date = weekDateKey(weekKey, di);
        map[`shift_${date}_${si + 1}`] = {
          ...shift,
          id: shift.id || `${di}-${si+1}`,
          shift: si + 1,
          person: shift.person || null,
          warehouse: shift.warehouse || day.warehouse || warehouse
        };
      });
    });
    return map;
  };

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || (!cloudUser && !guestMode) || !ready || !scheduleHydratedRef.current) return;

    const ownerUid=cloudUser?.uid||null;
    let active=true;
    scheduleExportOwnerRef.current=null;
    summaryWeekConfirmationRef.current=null;
    committedRevisionByWeekRef.current={};
    const unsub = onSnapshot(
      collection(db,'schedules'),
      {includeMetadataChanges:true,globalReadSingleFlight:true,globalScheduleConfirmation:true,globalScopeCurrent:()=>active&&globalReadCurrent(),globalScopeGeneration:globalReadGeneration},
      async snap => {
        if(!active||!globalReadCurrent())return;
        const readGeneration=globalReadGeneration();
        const weekDocs = snap.docs.filter(d => d.id !== 'main');

        // Never use a local optimistic snapshot as authoritative remote state.
        if (cloudRole === 'admin' && !legacyMigrationRef.current && weekDocs.length === 0) {
          legacyMigrationRef.current = true;
          try {
            const legacy = await getDoc(doc(db,'schedules','main'));
            if (legacy.exists()) {
              const data = legacy.data() || {};
              const entries = Object.entries(data.weeks || {});
              await Promise.all(entries.map(([weekId, week]) =>
                setDoc(doc(db,'schedules',weekId), {
                  weekId,
                  shifts: weekToShiftMap(week, weekId),
                  config: data.weekConfigs?.[weekId] || null,
                  updatedAt: serverTimestamp(),
                  updatedBy: cloudUser.uid
                }, {merge:true})
              ));
              await setDoc(doc(db,'settings','main'), {
                hours:data.hours || 10,
                rotation:data.rotation || 'P',
                warehouse:data.warehouse || 'PNT B',
                autoGenerateWeeks:!!data.autoGenerateWeeks,
                allow24h:!!data.allow24h,
                times:data.times || DEFAULT_TIMES,
                personColors:data.personColors || {P:DEFAULT_PEOPLE.P.color,M:DEFAULT_PEOPLE.M.color,L:DEFAULT_PEOPLE.L.color},
                 customPeople:data.customPeople || {},
                 conditions:data.conditions || [],
                 recoveryBalances:normalizeRecoveryBalances(data.recoveryBalances,Object.keys({...DEFAULT_PEOPLE,...(data.customPeople||{})})),
                 recoveryLedger:normalizeRecoveryLedger(data.recoveryLedger,Object.keys({...DEFAULT_PEOPLE,...(data.customPeople||{})})),
                migratedFromLegacyAt:serverTimestamp(),
                migratedBy:cloudUser.uid
              }, {merge:true});
            }
          } catch (e) {
            setCloudError('Nie udało się zmigrować starego grafiku. Kod: ' + (e?.code || e?.message || 'unknown'));
          }
        }

        if(!active||!globalReadCurrent()||globalReadGeneration()!==readGeneration||currentCloudUidRef.current!==ownerUid)return;
        const hadSummaryProof=!!summaryWeekConfirmationRef.current;
        summaryWeekConfirmationRef.current=null;
        try{
        const confirmedSummaryWeeks=new Set();
        const remoteWeeks = {};
        const remoteConfigs = {};
        const previousMaps=remoteShiftMapByWeekRef.current,previousConfigs=remoteWeekConfigByWeekRef.current;
        const nextMaps={},nextConfigs={},nextRevisions={...committedRevisionByWeekRef.current},nextUpdatedAt={...cloudUpdatedAtByWeekRef.current};

        try{
        weekDocs.forEach(d => {
          if (d.metadata.hasPendingWrites) return;
          const data = d.data() || {};
          if(Number.isSafeInteger(nextRevisions[d.id])&&(!Number.isSafeInteger(d.revision)||d.revision<nextRevisions[d.id])){
            if(previousMaps[d.id])nextMaps[d.id]=previousMaps[d.id];
            if(previousConfigs[d.id]){remoteConfigs[d.id]=previousConfigs[d.id];nextConfigs[d.id]=previousConfigs[d.id];}return;
          }
          if(Number.isSafeInteger(d.revision))nextRevisions[d.id]=d.revision;
          const shiftMap = data.shifts && typeof data.shifts === 'object'
            ? data.shifts
            : weekToShiftMap(data.week || [], d.id);
          // Empty is evidence only when the server returned an explicit week
          // document, not a local fallback or a malformed/missing payload.
          const revision=typeof d.revision==='number'?d.revision:typeof d.revision==='string'&&/^[1-9][0-9]{0,15}$/.test(d.revision)?Number(d.revision):null;
          const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
          const validRow=(row,slot)=>plain(row)&&Object.hasOwn(row,'person')&&
            (row.person===null||typeof row.person==='string'&&/^(?:P|M|L|E_[a-z0-9]+)$/.test(row.person))&&
            (!Object.hasOwn(row,'shift')||row.shift===slot);
          const start=new Date(d.id+'T00:00:00Z');
          const canonicalWeek=typeof d.id==='string'&&Number.isFinite(start.getTime())&&start.toISOString().slice(0,10)===d.id&&start.getUTCDay()===1;
          if(canonicalWeek&&plain(data)&&(!Object.hasOwn(data,'weekId')||data.weekId===d.id)&&Number.isSafeInteger(revision)&&revision>0){
            // The store permits authoritative sparse maps, including {}. A
            // missing slot is vacant only inside a valid returned document;
            // malformed rows and out-of-week keys are never empty evidence.
            const expected=new Map();
            for(let day=0;day<7;day++)for(const slot of [1,2])expected.set('shift_'+weekDateKey(d.id,day)+'_'+slot,slot);
            const explicitMap=Object.hasOwn(data,'shifts')&&plain(data.shifts)&&
              Object.entries(data.shifts).every(([key,row])=>expected.has(key)&&validRow(row,expected.get(key)));
            const explicitLegacyWeek=!Object.hasOwn(data,'shifts')&&Object.hasOwn(data,'week')&&Array.isArray(data.week)&&data.week.length<=7&&
              data.week.every(day=>plain(day)&&Array.isArray(day.shifts)&&day.shifts.length<=2&&day.shifts.every((row,index)=>validRow(row,index+1)));
            if(explicitMap||explicitLegacyWeek)confirmedSummaryWeeks.add(d.id);
          }
          nextMaps[d.id] = shiftMap;
          if (data.config) {
            remoteConfigs[d.id] = data.config;
            nextConfigs[d.id] = data.config;
          }
          nextUpdatedAt[d.id] = data.updatedAt?.toMillis?.() ?? null;
        });

        if(mainWriteLockRef.current)for(const [key,map] of Object.entries(previousMaps))if(!Object.hasOwn(nextMaps,key)&&Number.isSafeInteger(nextRevisions[key])){nextMaps[key]=map;if(previousConfigs[key]){remoteConfigs[key]=previousConfigs[key];nextConfigs[key]=previousConfigs[key];}}
        Object.entries(nextMaps).forEach(([key, shiftMap]) => {
          const fallback = emptyWeek(nextConfigs[key]?.warehouse || warehouse);
          remoteWeeks[key] = shiftMapToWeek(shiftMap, fallback, key);
        });
        }catch(error){
          if(active&&globalReadCurrent()&&globalReadGeneration()===readGeneration&&currentCloudUidRef.current===ownerUid){
            scheduleExportOwnerRef.current=null;
            setCloudError('Nie można potwierdzić danych wspólnego grafiku.');
          }
          return;
        }
        remoteShiftMapByWeekRef.current=nextMaps;remoteWeekConfigByWeekRef.current=nextConfigs;
        committedRevisionByWeekRef.current=nextRevisions;cloudUpdatedAtByWeekRef.current=nextUpdatedAt;
        cloudApplying.current = true;
        scheduleExportOwnerRef.current=ownerUid;
        summaryWeekConfirmationRef.current={scope:globalReadScope,generation:readGeneration,weeks:confirmedSummaryWeeks};
        if(ownerUid)legacyScheduleCacheRef.current=null;
        localDirtyShiftKeysRef.current={};localDirtyWeekConfigRef.current={};cloudDirtyRef.current=false;
        setWeeks(remoteWeeks);setWeekConfigs(remoteConfigs);
        setCloudUpdated(true);
        if (Object.keys(remoteWeeks).length === 0 && Object.keys(remoteConfigs).length === 0) {
          cloudApplying.current = false;
        }
        setTimeout(() => setCloudUpdated(false), 2500);
        }finally{if(hadSummaryProof&&!summaryWeekConfirmationRef.current&&active&&globalReadCurrent()&&globalReadGeneration()===readGeneration)setSummaryWeekConfirmationTick(n=>n+1);}
      },
      err => {if(active&&globalReadCurrent()){scheduleExportOwnerRef.current=null;if(summaryWeekConfirmationRef.current){summaryWeekConfirmationRef.current=null;setSummaryWeekConfirmationTick(n=>n+1);}setCloudError('Brak dostępu do wspólnego grafiku. Kod: ' + (err?.code || 'nieznany'));}}
    );
    return ()=>{active=false;scheduleExportOwnerRef.current=null;summaryWeekConfirmationRef.current=null;unsub();};
  },[cloudUser,guestMode,cloudRole,ready,globalReadEpoch]);
  const recordExportSettings = (session,revision,data) => {
    session.floor=revision;
    exportSettingsRef.current=data?{
      uid:session.uid,hours:data.hours,warehouse:data.warehouse,customPeople:data.customPeople
    }:null;
  };
  const settingsReadUnavailable='Ustawienia grafiku niedostępne – oczekujemy na aktualny odczyt serwera.';
  const settingsUnsavedConflict='Nowsze zmiany lokalne nie zostały zapisane. Zapis wstrzymany bez ponawiania. Zanotuj zmiany, wyloguj się i zaloguj ponownie, a następnie wprowadź je na aktualnych ustawieniach.';
  const plainSettingsObject=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
  // PostgreSQL BIGINT arrives as a decimal string in the generic store DTO.
  const sharedSettingsRevision=value=>{
    const n=typeof value==='number'?value:typeof value==='string'&&/^[1-9][0-9]{0,15}$/.test(value)?Number(value):null;
    return Number.isSafeInteger(n)&&n>0?n:null;
  };
  // Core settings are required; legacy optional fields may be absent, but may
  // not masquerade as confirmed malformed objects.
  const validSharedSettings=data=>plainSettingsObject(data)&&[8,10,12].includes(data.hours)&&
    typeof data.warehouse==='string'&&!!data.warehouse.trim()&&
    ['times','personColors','customPeople','recoveryBalances'].every(key=>data[key]===undefined||plainSettingsObject(data[key]))&&
    ['conditions','recoveryLedger'].every(key=>data[key]===undefined||Array.isArray(data[key]))&&
    ['autoGenerateWeeks','allow24h'].every(key=>data[key]===undefined||typeof data[key]==='boolean')&&
    (data.rotation===undefined||typeof data.rotation==='string'&&!!data.rotation.trim());
  const markSettingsUnavailable=()=>{
    exportSettingsRef.current=null;
    rangeAuthRef.current=null;
    setCloudSettingsReady(false);
    // Never manufacture a local edit, discard one already pending, or lower
    // its original CAS revision just because a read was unavailable.
    if(!cloudSettingsDirtyRef.current)setSettingsConfirmation(previous=>previous&&previous!==settingsReadUnavailable?previous:settingsReadUnavailable);
  };
  const applySharedSettings = snap => {
      const session=exportSessionRef.current;
      if(!session||session.uid!==currentCloudUidRef.current)return false;
      const data=snap.exists()===true?snap.data():null;
      const revision=sharedSettingsRevision(snap.revision);
      if(snap.id!=='main'||revision===null||!validSharedSettings(data)){
        markSettingsUnavailable();return false;
      }
      if(revision<Math.max(session.floor,remoteSettingsRevisionRef.current||0))return false;
      // A dirty form must not supply evidence, but can receive a new valid
      // read. Keep its original expected revision; never rebase its write.
      recordExportSettings(session,revision,data);
      setCloudSettingsReady(true);
      setSettingsConfirmation(previous=>previous===settingsReadUnavailable?'':previous);
      if(cloudSettingsDirtyRef.current){
        if(cloudSettingsConflictRef.current)setSettingsConfirmation(settingsUnsavedConflict);
        return true;
      }
      cloudSettingsConflictRef.current=false;
      remoteSettingsRevisionRef.current=revision;
      cloudSettingsApplyingRef.current = true;
      if (data.hours) setHours(data.hours);
      if (data.rotation) setRotation(data.rotation);
      if (data.warehouse) setWarehouse(data.warehouse);
      if (typeof data.autoGenerateWeeks === 'boolean') setAutoGenerateWeeks(data.autoGenerateWeeks);
      if (typeof data.allow24h === 'boolean') setAllow24h(data.allow24h);
      if (data.personColors) setPersonColors(data.personColors);
      if (data.customPeople && typeof data.customPeople==='object') setCustomPeople(data.customPeople);
      const remotePersonKeys=Object.keys({...DEFAULT_PEOPLE,...(data.customPeople||{})});
      if (data.conditions) setConditions(data.conditions);
      if (data.recoveryBalances) setRecoveryBalances(normalizeRecoveryBalances(data.recoveryBalances,remotePersonKeys));
      if (data.recoveryLedger) setRecoveryLedger(normalizeRecoveryLedger(data.recoveryLedger,remotePersonKeys));
      if (data.times) setTimes(data.times[data.hours || hours] || DEFAULT_TIMES[data.hours || hours]);
      settingsHydratedRef.current = true;
      setCloudSettingsReady(true);
      setCloudSettingsSnapshotTick(value => value + 1);
      return true;
  };
  useEffect(() => {
    exportSettingsRef.current=null;
    rangeAuthRef.current=null;
    // Confirmation and pending CAS edits belong to this exact account session.
    setCloudSettingsReady(false);setSettingsConfirmation('');
    cloudSettingsApplyingRef.current=false;cloudSettingsDirtyRef.current=false;
    cloudSettingsDirtyTrackingStartedRef.current=false;cloudSettingsLocalKeyRef.current=null;
    settingsHydratedRef.current=false;cloudSettingsRetryAttemptRef.current=0;cloudSettingsConflictRef.current=false;
    remoteSettingsRevisionRef.current=null;
    if (!CENTRAL_API_ENABLED || !db || (!cloudUser && !guestMode)) return;
    const session={uid:cloudUser?.uid||null,floor:0};
    exportSessionRef.current=session;
    let unsub,retry,generation=0;
    const current=()=>exportSessionRef.current===session&&currentCloudUidRef.current===session.uid;
    const refresh=()=>{
      if(!current())return;
      clearTimeout(retry);generation++;unsub?.();
      retry=setTimeout(subscribe,4000);
    };
    const subscribe=()=>{
      if(!current())return;
      const id=++generation;
      const active=()=>current()&&id===generation;
      unsub=onSnapshot(doc(db,'settings','main'),{globalReadSingleFlight:true,globalScopeCurrent:()=>active()&&globalReadCurrent(),globalScopeGeneration:globalReadGeneration},snap=>{
        if(active()&&globalReadCurrent()&&!snap.metadata.hasPendingWrites)applySharedSettings(snap);
      },err=>{
        if(!active()||!globalReadCurrent())return;
        markSettingsUnavailable();
        setCloudError('Brak dostępu do ustawień grafiku. Kod: ' + (err?.code || 'nieznany'));
        // The polling adapter deduplicates identical documents, even after errors.
        refresh();
      });
    };
    cloudSettingsReadRefreshRef.current=refresh;
    subscribe();
    return ()=>{
      clearTimeout(retry);
      unsub?.();
      if(cloudSettingsReadRefreshRef.current===refresh)cloudSettingsReadRefreshRef.current=null;
      exportSessionRef.current=null;
      exportSettingsRef.current=null;
      rangeAuthRef.current=null;
    };
  },[cloudUser,guestMode,cloudRole,globalReadEpoch]);

  // Wspólne strefy GPS są przechowywane niezależnie od ustawień grafiku,
  // aby lokalizator mógł je kalibrować, a wszystkie konta odczytywać tę samą konfigurację.
  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || (!cloudUser && !guestMode)) return;
    warehouseGeoCloudReadyRef.current = false;
    let active=true;
    const current=()=>active&&globalReadCurrent();
    const unsub = onSnapshot(doc(db,'warehouseZones','main'),{globalReadSingleFlight:true,globalScopeCurrent:current,globalScopeGeneration:globalReadGeneration}, snap => {
      if(!current())return;
      if (snap.exists()) {
        const data = snap.data() || {};
        warehouseGeoCloudApplyingRef.current = true;
        setWarehouseGeo(data.warehouseGeo && typeof data.warehouseGeo === 'object' ? data.warehouseGeo : {});
      } else {
        // Brak centralnego dokumentu: zachowaj istniejące strefy z urządzenia,
        // aby można je było przenieść do wspólnej konfiguracji zamiast skasować.
        setWarehouseGeo(previous => ({...previous}));
      }
      warehouseGeoCloudReadyRef.current = true;
    }, err => {
      if(!current())return;
      warehouseGeoCloudReadyRef.current = false;
      setCloudError('Nie udało się pobrać wspólnych stref GPS. Kod: ' + (err?.code || 'unknown'));
    });
    return () => {active=false;unsub();};
  },[cloudUser?.uid,cloudUser?.role,guestMode,cloudRole,globalReadEpoch]);

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !ready || !warehouseGeoCloudReadyRef.current
      || !cloudUser || !['admin','locator'].includes(cloudRole)) return;
    if (warehouseGeoCloudApplyingRef.current) {
      warehouseGeoCloudApplyingRef.current = false;
      return;
    }
    if (warehouseGeoCloudSaveTimerRef.current) clearTimeout(warehouseGeoCloudSaveTimerRef.current);
    const snapshot = JSON.stringify(warehouseGeo || {});
    warehouseGeoCloudSaveTimerRef.current = setTimeout(async () => {
      try {
        await setDoc(doc(db,'warehouseZones','main'), {
          warehouseGeo: JSON.parse(snapshot),
          updatedAt: serverTimestamp(),
          updatedBy: cloudUser.uid
        }, {merge:true});
      } catch (error) {
        console.error('Nie udało się zapisać wspólnych stref GPS:', error);
        setCloudError('Nie udało się zsynchronizować stref GPS. Kod: ' + (error?.code || 'unknown'));
      }
    }, 350);
    return () => {
      if (warehouseGeoCloudSaveTimerRef.current) clearTimeout(warehouseGeoCloudSaveTimerRef.current);
    };
  },[warehouseGeo,ready,cloudUser?.uid,cloudRole]);

  useEffect(() => {
    if (!ready || !settingsHydratedRef.current) return;
    const localKey=JSON.stringify([hours,rotation,warehouse,autoGenerateWeeks,allow24h,times,personColors,customPeople,conditions,recoveryBalances,recoveryLedger]);
    if (cloudSettingsApplyingRef.current) {
      cloudSettingsApplyingRef.current = false;
      cloudSettingsDirtyTrackingStartedRef.current = true;
      cloudSettingsLocalKeyRef.current=localKey;
      return;
    }
    if (!cloudSettingsDirtyTrackingStartedRef.current) {
      cloudSettingsDirtyTrackingStartedRef.current = true;
      cloudSettingsLocalKeyRef.current=localKey;
      return;
    }
    if(cloudSettingsLocalKeyRef.current===localKey)return;
    cloudSettingsLocalKeyRef.current=localKey;
    cloudSettingsDirtyRef.current = true;
    if(CENTRAL_API_ENABLED&&cloudRole==='admin'&&cloudUser)setSettingsConfirmation(cloudSettingsConflictRef.current?settingsUnsavedConflict:'Ustawienia lokalne – oczekują potwierdzenia serwera.');
    cloudSettingsRevisionRef.current += 1;
  },[ready,cloudSettingsReady,cloudSettingsSnapshotTick,hours,rotation,warehouse,autoGenerateWeeks,allow24h,times,personColors,customPeople,conditions,recoveryBalances,recoveryLedger]);

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser || cloudRole !== 'admin' || !ready
      || !cloudSettingsReady || !cloudSettingsDirtyRef.current || cloudSettingsConflictRef.current) return;

    const session=exportSessionRef.current;
    const active=()=>session&&session===exportSessionRef.current&&currentCloudUidRef.current===cloudUser.uid;
    if (cloudSettingsSaveTimerRef.current) clearTimeout(cloudSettingsSaveTimerRef.current);
    cloudSettingsSaveTimerRef.current = setTimeout(async () => {
      if(!active()||cloudSettingsConflictRef.current)return;
      const revision = cloudSettingsRevisionRef.current;
      const settings = {
        hours,rotation,warehouse,autoGenerateWeeks,allow24h,
        times:{8:DEFAULT_TIMES[8],10:DEFAULT_TIMES[10],12:DEFAULT_TIMES[12],[hours]:times},
        personColors,customPeople,
        conditions,recoveryBalances,recoveryLedger,
        updatedAt:serverTimestamp(),
        updatedBy:cloudUser.uid
      };
      try {
        const expectedRevision=remoteSettingsRevisionRef.current;
        if(!Number.isSafeInteger(expectedRevision)||expectedRevision<=0)throw new Error('REVISION_CONFLICT');
        const saved=await setDoc(doc(db,'settings','main'),settings,{merge:true,expectedRevision});
        if(!active())return;
        const savedRevision=sharedSettingsRevision(saved?.revision);
        if(saved?.id!=='main'||savedRevision===null||savedRevision!==expectedRevision+1||
          savedRevision<session.floor||savedRevision<(remoteSettingsRevisionRef.current||0)||!validSharedSettings(saved.data))throw new Error('SETTINGS_SAVE_RESPONSE_INCOMPLETE');
        recordExportSettings(session,savedRevision,saved.data);
        remoteSettingsRevisionRef.current=Math.max(savedRevision,remoteSettingsRevisionRef.current||0);
        cloudSettingsRetryAttemptRef.current = 0;
        if (revision === cloudSettingsRevisionRef.current) {
          cloudSettingsDirtyRef.current = false;
          setSettingsConfirmation('');
        } else {
          setCloudSettingsRetryTick(value => value + 1);
        }
      } catch (error) {
        if(!active())return;
        const code=error?.code||error?.message;
        if(code==='REVISION_CONFLICT'||code==='RECOVERY_STALE'||code==='RECOVERY_ATOMIC_REQUIRED'||code==='SETTINGS_SAVE_RESPONSE_INCOMPLETE'){
          const newerLocalEdit=revision!==cloudSettingsRevisionRef.current;
          cloudSettingsConflictRef.current=true;
          cloudSettingsRetryAttemptRef.current=0;
          clearTimeout(cloudSettingsSaveTimerRef.current);cloudSettingsSaveTimerRef.current=null;
          if(!newerLocalEdit)cloudSettingsDirtyRef.current=false;
          markSettingsUnavailable();
          if(newerLocalEdit){
            // Preserve a newer unsaved edit. Never adopt the remote revision
            // as its base, and never retry it without explicit re-entry.
            setSettingsConfirmation(settingsUnsavedConflict);
            cloudSettingsReadRefreshRef.current?.();
            return;
          }
          remoteSettingsRevisionRef.current=null;
          setSettingsConfirmation('Nie potwierdzono zapisu ustawień. Serwer mógł zapisać nowsze dane; lokalny zapis nie będzie sam ponawiany.');
          try{
            const fresh=await getDoc(doc(db,'settings','main'));
            if(active()&&(revision!==cloudSettingsRevisionRef.current||!applySharedSettings(fresh)))cloudSettingsReadRefreshRef.current?.();
          }catch{if(active())cloudSettingsReadRefreshRef.current?.();}
          return;
        }
        const neutral=mainCollisionMessage(code);
        if(neutral){
          cloudSettingsDirtyRef.current=false;
          cloudSettingsRetryAttemptRef.current=0;
          setSettingsConfirmation(neutral);
          return;
        }
        console.error('Nie udało się zapisać wspólnych ustawień grafiku:', error);
        setSettingsConfirmation('Nie potwierdzono zapisu wspólnych ustawień na serwerze.');
        setCloudError('Nie udało się zapisać wspólnych ustawień. Kod: ' + (error?.code || 'unknown'));
        const delay = Math.min(30000,1000 * (2 ** Math.min(cloudSettingsRetryAttemptRef.current,5)));
        cloudSettingsRetryAttemptRef.current += 1;
        cloudSettingsSaveTimerRef.current = setTimeout(
          () => setCloudSettingsRetryTick(value => value + 1),
          delay
        );
      }
    },250);

    return () => {
      if (cloudSettingsSaveTimerRef.current) {
        clearTimeout(cloudSettingsSaveTimerRef.current);
        cloudSettingsSaveTimerRef.current = null;
      }
    };
  },[ready,cloudSettingsReady,cloudSettingsRetryTick,cloudUser,cloudRole,hours,rotation,warehouse,autoGenerateWeeks,allow24h,times,personColors,customPeople,conditions,recoveryBalances,recoveryLedger]);
  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser) return;
    const q = cloudRole === 'admin'
      ? collection(db,'proposals')
      : query(collection(db,'proposals'),where('fromUid','==',cloudUser.uid));
    let active=true;
    const current=()=>active&&globalReadCurrent();
    const unsub = onSnapshot(q,{globalReadSingleFlight:true,globalScopeCurrent:current,globalScopeGeneration:globalReadGeneration},snap => {
      if(!current())return;
      setProposals(snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))));
    }, err => {if(current())setCloudError('Brak dostępu do propozycji zamian. Kod: ' + (err?.code || 'unknown'));});
    return ()=>{active=false;unsub();};
  },[cloudUser,cloudRole,guestMode,globalReadEpoch]);

  useEffect(() => {
    const key=cloudUser?.personKey;
    if(key && PERSON_KEYS.includes(key) && !customPeople[key]?.archived) setMyPerson(key);
  },[cloudUser?.personKey,customPeople]);

  // Central schedule mutations use commitMainWeek, saveOff and approveProposal.
  // No background retry or persisted optimistic main schedule mutations.

  const getLastReportForStatus = status => getLastReportForStatusFromHistory(reportHistory,status,myPerson);

  const applyReportContinuity = status => {
    const last = getLastReportForStatus(status);
    if (!last) return;

    if (status !== 'W drodze') {
      if (last.warehouse) setReportWarehouse(String(last.warehouse).split('->')[0] || reportWarehouse);
      if (last.ramp) setReportRamp(last.ramp);
    } else if (last.warehouse && String(last.warehouse).includes('->')) {
      const parts = String(last.warehouse).split('->');
      if (parts[0]) setReportFromWarehouse(parts[0]);
      if (parts[1]) setReportToWarehouse(parts[1]);
      if (last.loaded) setReportLoaded(last.loaded);
    }

    const baseMinutes = Number(last.durationMinutes) || parseReportDurationMinutes(last.text);
    if (baseMinutes > 0) {
      const elapsed = Math.max(0, Math.floor((Date.now() - new Date(last.createdAt || Date.now()).getTime()) / 60000));
      setReportDuration(formatReportDuration(baseMinutes + elapsed));
    }
  };

  const applyLocationSuggestion = suggestion => {
    if (!suggestion) return;
    setReportStatus(suggestion.status || 'W drodze');
    if (suggestion.status === 'W drodze') {
      setReportFromWarehouse(suggestion.from || reportFromWarehouse);
      setReportToWarehouse(suggestion.to || reportToWarehouse);
    } else if (suggestion.warehouse) {
      setReportWarehouse(suggestion.warehouse);
    }
    setTab('ustawienia');
    setTimeout(() => setReportModal(true), 80);
  };

  const toggleVehicleTracking = async () => {
    if (locationBusy) return;
    setLocationBusy(true);
    try {
      if (locationTracking) {
        await stopVehicleLocationTracking();
        setLocationTracking(false);
        Alert.alert('Lokalizacja','Nadajnik GPS został wyłączony.');
      } else {
        const result = await startVehicleLocationTracking({vehicleId:vehicleRegistration,registration:vehicleRegistration});
        if (result.ok) {
          setLocationTracking(true);
          Alert.alert('Lokalizacja aktywna','Służbowy telefon będzie wysyłał pozycję w tle.');
        } else if (result.reason === 'background-permission') {
          Alert.alert('Lokalizacja','Android nie przyznał dostępu do lokalizacji w tle. Włącz „Zawsze zezwalaj” w ustawieniach aplikacji.');
        } else if (result.reason === 'foreground-permission') {
          Alert.alert('Lokalizacja','Brak zgody na lokalizację.');
        } else if (result.reason === 'vehicle-assignment-mismatch') {
          Alert.alert('Lokalizacja','Ten telefon ma przypisany inny pojazd niż ustawiony centralnie przez administratora. Odśwież przypisanie pojazdu i spróbuj ponownie.');
        } else if (result.reason === 'central-config') {
          Alert.alert('Lokalizacja','Nie udało się odczytać centralnego przypisania pojazdu z Firebase. Sprawdź połączenie z internetem i uprawnienia konta.');
        } else if (result.reason === 'vehicle-assignment') {
          Alert.alert('Lokalizacja','Brak centralnego przypisania pojazdu. Administrator musi najpierw przypisać numer rejestracyjny.');
        } else {
          Alert.alert('Lokalizacja','Do działania potrzebne jest połączenie z Firebase.');
        }
      }
    } catch(e) {
      Alert.alert('Lokalizacja','Nie udało się uruchomić nadajnika: '+(e?.message||'nieznany błąd'));
    } finally { setLocationBusy(false); }
  };

  const calibrateWarehouse = async name => {
    if (Platform.OS === 'web') {
      Alert.alert('GPS','Kalibrację wykonaj na służbowym telefonie z Androidem.');
      return;
    }
    try {
      const fg=await Location.requestForegroundPermissionsAsync();
      if (fg.status!=='granted') { Alert.alert('GPS','Brak zgody na lokalizację.'); return; }
      const pos=await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.High});
      const accuracy=Number(pos.coords.accuracy||0);
      setWarehouseGeo(prev=>({...prev,[name]:{latitude:pos.coords.latitude,longitude:pos.coords.longitude,radius:220,accuracy,updatedAt:Date.now()}}));
      Alert.alert('Strefa ustawiona',name+' zapisany w bieżącej pozycji GPS.');
    } catch(e) { Alert.alert('GPS','Nie udało się pobrać pozycji.'); }
  };

  const openReportModal = () => {
    applyReportContinuity(reportStatus);
    setReportModal(true);
  };

  const reportText = () => {
    const reg = vehicleRegistration.trim().toUpperCase();
    if (!reg) return '';
    if (reportStatus === 'W drodze') {
      return `${reg} w drodze ${compactWarehouse(reportFromWarehouse)}->${compactWarehouse(reportToWarehouse)} ${reportLoaded}`;
    }
    if (reportStatus === 'Zaczynam pracę, jestem na miejscu') {
      return `${reg} ${compactWarehouse(reportWarehouse)} zaczynam pracę, jestem na miejscu`;
    }
    if (reportStatus === 'Koniec zmiany') {
      return `${reg} ${compactWarehouse(reportWarehouse)} koniec zmiany`;
    }
    const ramp = reportRamp.trim();
    const duration = reportDuration.trim();
    return `${reg} ${compactWarehouse(reportWarehouse)}${ramp ? ` ${ramp}` : ''} ${reportStatus.toLowerCase()}${duration ? ` ${duration}` : ''}`;
  };

  const openWhatsAppReport = async () => {
    const text = reportText();
    if (!text) {
      Alert.alert('Raport','Uzupełnij numer rejestracyjny w ustawieniach.');
      return;
    }
    setReportBusy(true);
    try {
      await Clipboard.setStringAsync(text);
      const reportEntry = {text,status:reportStatus,warehouse:reportStatus === 'W drodze' ? reportFromWarehouse + '->' + reportToWarehouse : reportWarehouse,ramp:reportRamp.trim(),loaded:reportLoaded,durationMinutes:parseReportDurationMinutes(reportDuration),createdAt:new Date().toISOString(),uid:cloudUser?.uid || null,email:cloudUser?.email || null,person:myPerson};
      if (CENTRAL_API_ENABLED && db && cloudUser) await addDoc(collection(db,'whatsappReports'),reportEntry);
      else setReportHistory(prev => [reportEntry,...prev].slice(0,100));
      if (reportGroupLink.trim()) await Linking.openURL(reportGroupLink.trim());
      else { try { await Linking.openURL('whatsapp://send?text=' + encodeURIComponent(text)); } catch(e) { await Linking.openURL('whatsapp://'); } }
      setReportModal(false);
      Alert.alert('Raport gotowy','Tekst raportu został skopiowany. W WhatsApp wklej go do grupy i naciśnij WYŚLIJ.');
    } catch (e) {
      Alert.alert('WhatsApp','Nie udało się otworzyć WhatsApp. Tekst raportu został skopiowany do schowka.');
    } finally {
      setReportBusy(false);
    }
  };

  const resendReport = async text => {
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      const waUrl = reportGroupLink.trim() ? reportGroupLink.trim() : 'whatsapp://send?text=' + encodeURIComponent(text);
      await Linking.openURL(waUrl);
    } catch(e) { Alert.alert('WhatsApp','Raport skopiowano do schowka, ale nie udało się otworzyć WhatsApp.'); }
  };

  useEffect(() => {
    reportStatusRef.current = reportStatus;
  },[reportStatus]);

  useEffect(() => {
    if (!reportAlarm) {
      Vibration.cancel();
      return;
    }
    if (Platform.OS !== 'web') {
      Vibration.vibrate([0,700,250,700,500], true);
    }
    return () => Vibration.cancel();
  },[reportAlarm]);

  const ensureReportNotificationChannel = async () => {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync(REPORT_NOTIFICATION_CHANNEL_ID, {
      name: 'Raport godzinowy',
      description: 'Alarmy przypominające o raporcie WhatsApp 20 minut przed pełną godziną.',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0,700,250,700,500],
      enableVibrate: true,
      enableLights: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
      sound: 'default',
      showBadge: true
    });
  };

  const requestReportNotifications = async () => {
    if (Platform.OS === 'web') return false;
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const requested = await Notifications.requestPermissionsAsync();
    return requested.granted;
  };

  const cancelReportNotifications = async () => {
    if (Platform.OS !== 'web') {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const reportNotifications = scheduled.filter(
        item => item.content?.data?.type === 'work-report'
      );
      await Promise.all(reportNotifications.map(
        item => Notifications.cancelScheduledNotificationAsync(item.identifier)
      ));
    }
    await AsyncStorage.removeItem(REPORT_NOTIFICATION_IDS_KEY);
  };

  const scheduleReportNotifications = async () => {
    if (Platform.OS === 'web' || !ready) return;
    if (!reportsEnabled || !vehicleRegistration.trim()) {
      await cancelReportNotifications();
      return;
    }
    const granted = await requestReportNotifications();
    if (!granted) return;
    await ensureReportNotificationChannel();

    await cancelReportNotifications();
    const ids = [];
    const today = new Date();
    const startDay = monday(today);

    for (let weekOffset = 0; weekOffset < 2; weekOffset++) {
      const weekStart = addDays(startDay,weekOffset * 7);
      const key = iso(weekStart);
      const week = weeks[key] || null;
      if (!week) continue;

      for (let di = 0; di < week.length; di++) {
        const day = week[di];
        const shiftDate = addDays(weekStart,di);
        for (let si = 0; si < (day.shifts || []).length; si++) {
          const shift = day.shifts[si];
          if (shift.person !== myPerson) continue;
          const weekTimes = weekConfigs[key]?.times
            || DEFAULT_TIMES[weekConfigs[key]?.hours || hours]
            || times;
          const shiftTimes = weekTimes;
          const startMin = parseHM(si === 0 ? shiftTimes.s1 : shiftTimes.s2);
          let endMin = parseHM(si === 0 ? shiftTimes.e1 : shiftTimes.e2);
          if (endMin <= startMin) endMin += 24 * 60;
          const shiftStart = new Date(shiftDate);
          shiftStart.setHours(Math.floor(startMin/60),startMin%60,0,0);
          const shiftEnd = new Date(shiftStart);
          shiftEnd.setMinutes(endMin);
          const first = new Date(shiftStart);
          first.setMinutes(40,0,0);
          if (first <= shiftStart) first.setHours(first.getHours()+1);

          for (let t = new Date(first); t < shiftEnd; t = new Date(t.getTime() + 3600000)) {
            if (t <= new Date()) continue;
            const notification = await Notifications.scheduleNotificationAsync({
              content: {
                title: '🚨 RAPORT GODZINOWY',
                body: `Za 20 min pełna godzina. ${PEOPLE[myPerson]?.name || ''}, przygotuj raport.`,
                sound: 'default',
                priority: Notifications.AndroidNotificationPriority.MAX,
                sticky: true,
                vibrate: [0,700,250,700,500],
                data: {type:'work-report', alarm:true}
              },
              trigger: {
                type: Notifications.SchedulableTriggerInputTypes.DATE,
                date: new Date(t),
                channelId: REPORT_NOTIFICATION_CHANNEL_ID
              }
            });
            ids.push(notification);
            await AsyncStorage.setItem(REPORT_NOTIFICATION_IDS_KEY,JSON.stringify(ids));
          }
        }
      }
    }
    await AsyncStorage.setItem(REPORT_NOTIFICATION_IDS_KEY,JSON.stringify(ids));
  };

  useEffect(() => {
    if (!ready) return;
    let active = true;
    AsyncStorage.getItem(WEEKLY_SUMMARY_SCHEDULE_KEY).then(raw => {
      if (!active || !raw) return;
      try {
        const saved = JSON.parse(raw);
        if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved.date || '') && /^([01]\d|2[0-3]):[0-5]\d$/.test(saved.time || '')) {
          setWeeklySummaryOverride(saved);
          setWeeklySummaryDateDraft(saved.date);
          setWeeklySummaryTimeDraft(saved.time);
        }
      } catch (error) {
        console.warn('Nie udało się odczytać jednorazowego terminu raportu:', error);
      }
    }).catch(error => console.warn('Nie udało się odczytać ustawień raportu:', error));
    return () => { active = false; };
  },[ready]);

  const saveWeeklySummaryOverride = async () => {
    const date = String(weeklySummaryDateDraft || '').trim();
    const time = String(weeklySummaryTimeDraft || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      Alert.alert('Nieprawidłowy termin','Wpisz datę w formacie RRRR-MM-DD i godzinę w formacie GG:MM.');
      return;
    }
    const [year,month,day] = date.split('-').map(Number);
    const [hour,minute] = time.split(':').map(Number);
    const scheduledDate = new Date(year,month-1,day,hour,minute,0,0);
    if (scheduledDate <= new Date() || scheduledDate.getFullYear()!==year || scheduledDate.getMonth()!==month-1 || scheduledDate.getDate()!==day) {
      Alert.alert('Nieprawidłowy termin','Wybierz prawidłową datę i godzinę w przyszłości.');
      return;
    }
    try {
      const granted = await requestReportNotifications();
      if (!granted) {
        Alert.alert('Brak uprawnień','Zezwól aplikacji na powiadomienia, aby zaplanować przypomnienie o raporcie.');
        return;
      }
      const value = {date,time};
      await AsyncStorage.setItem(WEEKLY_SUMMARY_SCHEDULE_KEY,JSON.stringify(value));
      setWeeklySummaryOverride(value);
      await scheduleWeeklySummaryNotifications();
      Alert.alert('Zapisano termin',`Najbliższe podsumowanie przypomni się ${date} o ${time}. Kolejne wrócą do niedzieli 20:00.`);
    } catch (error) {
      Alert.alert('Błąd','Nie udało się zapisać nowego terminu podsumowania.');
    }
  };

  const clearWeeklySummaryOverride = async () => {
    try {
      await AsyncStorage.removeItem(WEEKLY_SUMMARY_SCHEDULE_KEY);
      setWeeklySummaryOverride(null);
      await scheduleWeeklySummaryNotifications();
      Alert.alert('Przywrócono harmonogram','Najbliższy raport ponownie przypomni się w niedzielę o 20:00.');
    } catch (error) {
      Alert.alert('Błąd','Nie udało się anulować jednorazowej zmiany terminu.');
    }
  };

  const openWeeklySummaryPreview = () => {
    setWeekStart(monday(new Date()));
    setWeeklySummaryAutoSharePending(false);
    weeklySummaryAutoShareStartedRef.current = false;
    setExportModal(true);
  };

  const cancelWeeklySummaryNotifications = async () => {
    if (Platform.OS === 'web') return;
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const weekly = scheduled.filter(item => item.content?.data?.type === 'weekly-summary');
    await Promise.all(weekly.map(item => Notifications.cancelScheduledNotificationAsync(item.identifier)));
  };

  const ensureWeeklySummaryNotificationChannel = async () => {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync(WEEKLY_SUMMARY_NOTIFICATION_CHANNEL_ID, {
      name: 'Podsumowanie tygodnia',
      description: 'Powiadomienie o możliwości wygenerowania JPG podsumowania grafiku.',
      importance: Notifications.AndroidImportance.DEFAULT,
      sound: 'default',
      showBadge: true
    });
  };

  const scheduleWeeklySummaryNotifications = async () => {
    if (Platform.OS === 'web') return;
    if (!ready || (CENTRAL_API_ENABLED && cloudRole !== 'admin')) {
      await cancelWeeklySummaryNotifications();
      return;
    }
    const granted = await requestReportNotifications();
    if (!granted) return;
    await ensureWeeklySummaryNotificationChannel();
    await cancelWeeklySummaryNotifications();

    const now = new Date();
    const firstSunday = new Date(now);
    firstSunday.setDate(firstSunday.getDate() + ((7 - firstSunday.getDay()) % 7));
    firstSunday.setHours(20, 0, 0, 0);
    if (firstSunday <= now) firstSunday.setDate(firstSunday.getDate() + 7);

    let oneOffDate = null;
    const oneOffWeekStart = monday(firstSunday);
    try {
      const rawOverride = await AsyncStorage.getItem(WEEKLY_SUMMARY_SCHEDULE_KEY);
      const override = rawOverride ? JSON.parse(rawOverride) : null;
      if (override && /^\d{4}-\d{2}-\d{2}$/.test(override.date || '') && /^([01]\d|2[0-3]):[0-5]\d$/.test(override.time || '')) {
        const [year,month,day] = override.date.split('-').map(Number);
        const [hour,minute] = override.time.split(':').map(Number);
        const candidate = new Date(year,month-1,day,hour,minute,0,0);
        if (candidate > now && candidate.getFullYear()===year && candidate.getMonth()===month-1 && candidate.getDate()===day) {
          oneOffDate = candidate;
        } else {
          await AsyncStorage.removeItem(WEEKLY_SUMMARY_SCHEDULE_KEY);
          setWeeklySummaryOverride(null);
        }
      }
    } catch (error) {
      console.warn('Nie udało się odczytać jednorazowego terminu raportu:', error);
    }

    const scheduleWeeklyNotification = async (notificationDate, reportWeekStart, oneOff=false) => {
      const reportWeekEnd = addDays(reportWeekStart, 6);
      const dateRange = `${shortDate(reportWeekStart)}-${shortDate(reportWeekEnd)}`;
      await Notifications.scheduleNotificationAsync({
        content: {
          title: oneOff ? 'PRZESUNIĘTE PODSUMOWANIE TYGODNIA' : 'PODSUMOWANIE TYGODNIA',
          body: `Kliknij, aby wygenerować JPG i udostępnić raport za ${dateRange}.`,
          sound: 'default',
          data: {type: 'weekly-summary', weekStart: iso(reportWeekStart), oneOff}
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: notificationDate,
          channelId: WEEKLY_SUMMARY_NOTIFICATION_CHANNEL_ID
        }
      });
    };

    if (oneOffDate) {
      await scheduleWeeklyNotification(oneOffDate, oneOffWeekStart, true);
      const daysUntilNextSunday = (7 - oneOffDate.getDay()) % 7 || 7;
      const nextRegularSunday = addDays(oneOffDate,daysUntilNextSunday);
      nextRegularSunday.setHours(20,0,0,0);
      for (let weekOffset = 0; weekOffset < 51; weekOffset++) {
        const notificationDate = addDays(nextRegularSunday,weekOffset*7);
        await scheduleWeeklyNotification(notificationDate,monday(notificationDate),false);
      }
    } else {
      for (let weekOffset = 0; weekOffset < 52; weekOffset++) {
        const notificationDate = addDays(firstSunday,weekOffset*7);
        await scheduleWeeklyNotification(notificationDate,monday(notificationDate),false);
      }
    }
  };

  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    let mounted = true;
    const openReportAlarm = async response => {
      const notification = response?.notification?.request;
      const type = notification?.content?.data?.type;
      const id = notification?.identifier;
      if ((type !== 'work-report' && type !== 'weekly-summary') || !mounted) return;
      if (id && handledReportNotificationRef.current === id) return;
      if (id) {
        try {
          const raw = await AsyncStorage.getItem(REPORT_LAST_HANDLED_NOTIFICATION_KEY);
          const handled = raw ? JSON.parse(raw) : [];
          const handledIds = Array.isArray(handled) ? handled : (raw ? [raw] : []);
          if (handledIds.includes(id) || handledReportNotificationRef.current === id) return;
          const nextHandled = [id,...handledIds].filter(Boolean).slice(0,50);
          handledReportNotificationRef.current = id;
          await AsyncStorage.setItem(REPORT_LAST_HANDLED_NOTIFICATION_KEY,JSON.stringify(nextHandled));
        } catch(e) {
          if (handledReportNotificationRef.current === id) return;
          handledReportNotificationRef.current = id;
        }
      }
      if (type === 'weekly-summary') {
        const weekKey = String(notification?.content?.data?.weekStart || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) return;
        if (notification?.content?.data?.oneOff) {
          await AsyncStorage.removeItem(WEEKLY_SUMMARY_SCHEDULE_KEY).catch(()=>{});
          setWeeklySummaryOverride(null);
          setTimeout(() => scheduleWeeklySummaryNotifications().catch(error => console.warn('Nie udało się przywrócić stałego terminu raportu:', error)), 500);
        }
        const [year, month, day] = weekKey.split('-').map(Number);
        weeklySummaryAutoShareStartedRef.current = false;
        setWeekStart(new Date(year, month - 1, day));
        setExportModal(true);
        setWeeklySummaryAutoSharePending(true);
        return;
      }
      applyReportContinuity(reportStatusRef.current);
      setReportModal(false);
      setReportAlarm(true);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(openReportAlarm);
    Notifications.getLastNotificationResponseAsync?.().then(openReportAlarm).catch(()=>{});
    return () => {
      mounted = false;
      sub.remove();
    };
  },[ready]);

  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const timer = setTimeout(() => {
      scheduleReportNotifications().catch(error => {
        console.error('Nie udało się zaplanować alarmów raportu:', error);
      });
    }, 800);
    return () => clearTimeout(timer);
  },[ready,reportsEnabled,myPerson,weeks,weekConfigs,times,vehicleRegistration]);

  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const timer = setTimeout(() => {
      scheduleWeeklySummaryNotifications().catch(error => {
        console.error('Nie udało się zaplanować podsumowania tygodnia:', error);
      });
    }, 1000);
    return () => clearTimeout(timer);
  },[ready,cloudRole]);

  // A rendered login/guest callback can outlive its screen. Require both the
  // rendered boot readiness and the current synchronous identity and epochs.
  // This retires anonymous callbacks before React commits auth/guest changes,
  // even when an authenticated session later returns to the login screen.
  const authScreenGeneration=reportIdentityRef.durationGeneration??0;
  const authLogoutGeneration=rangeLogoutPendingRef.durationGeneration??0;
  const authScreenCurrent=()=>cloudReady&&cloudReadyRef.current&&!authBusyRef.current&&
    !rangeLogoutPendingRef.current&&reportIdentityRef.current===null&&
    (reportIdentityRef.durationGeneration??0)===authScreenGeneration&&
    (rangeLogoutPendingRef.durationGeneration??0)===authLogoutGeneration;
  const cloudLogin = async () => {
    if(!authScreenCurrent()||guestModeRef.current)return;
    authBusyRef.current=true;setAuthBusy(true); setCloudError('');
    try{
      await AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'1');
      setRememberLogin(true);
      const user=await apiLogin(authEmail.trim(),authPassword);
      setCloudUser(user);
      setCloudRole(user?.role==='admin'?'admin':user?.role==='locator'?'locator':'employee');
      setGuestMode(false);
      setAuthPassword('');
      setCloudReady(true);
    }catch(e){
      setCloudError(e?.code==='INVALID_CREDENTIALS'?'Nieprawidłowy e-mail lub hasło.':'Nie udało się zalogować do centralnego serwera.');
    }finally{authBusyRef.current=false;setAuthBusy(false);}
  };

  const cloudRegister = async () => {
    if(!authScreenCurrent()||guestModeRef.current)return;
    authBusyRef.current=true;setAuthBusy(true); setCloudError('');
    try{
      const email=authEmail.trim();
      if(!email){setCloudError('Wpisz adres e-mail.');return;}
      if(authPassword.length<6){setCloudError('Hasło musi mieć co najmniej 6 znaków.');return;}
      const data=await api('/auth/register',{method:'POST',body:{email,password:authPassword,displayName:email.split('@')[0]}});
      await AsyncStorage.setItem('grafik-pracy-api-token-v1',data.token);
      setCloudUser(data.user);
      setCloudRole(data.user?.role==='admin'?'admin':data.user?.role==='locator'?'locator':'employee');
      setGuestMode(false);
      setAuthPassword('');
      setCloudReady(true);
    }catch(e){
      setCloudError(e?.code==='USER_ALREADY_EXISTS'?'Ten e-mail jest już zarejestrowany. Zamiast tworzyć konto, użyj ZALOGUJ SIĘ.':'Nie udało się utworzyć konta.');
    }finally{authBusyRef.current=false;setAuthBusy(false);}
  };

  // Guest entry is independent of an authenticated account. Do not start it
  // while initial session verification or a login/register request is pending.
  const enterGuestMode=()=>{
    if(!authScreenCurrent()||guestModeRef.current)return;
    setAuthEmail('');setAuthPassword('');setCloudError('');
    setGuestMode(true);setTab('teraz');
  };
  const returnToLogin=()=>{
    if(!authScreenCurrent()||!guestModeRef.current)return;
    setAuthEmail('');setAuthPassword('');setCloudError('');
    setGuestMode(false);setTab('grafik');
  };

  const cloudLogout = async () => {
    // Retire only range read/export admission before awaiting the existing STOP/logout.
    // Already admitted device writes are not retracted.
    rangeLogoutPendingRef.current++;rangeLogoutPendingRef.globalReadGeneration=(rangeLogoutPendingRef.globalReadGeneration??0)+1;rangeLogoutPendingRef.durationGeneration=(rangeLogoutPendingRef.durationGeneration??0)+1;rangeLogoutPendingRef.durationRetire?.();rangeAuthRef.current=null;
    setRangeLogoutPending(true);setScheduleRangeSelection(null);
    try{
      await stopVehicleLocationTracking();
      await AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'0');
      setRememberLogin(false);
      await apiLogout();
      setCloudUser(null);
      setCloudRole('employee');
      setCloudReady(true);
      setScheduleConfirmation('');
      setSettingsConfirmation('');
      setScheduleExportWarning('');
      setExportModal(false);setWeeks({});setWeekConfigs({});receiveLayerSnapshot(null);setMainBlock('');
    }catch(e){setCloudError('Nie udało się bezpiecznie wylogować. Spróbuj ponownie.');}
    finally{rangeLogoutPendingRef.current--;setRangeLogoutPending(rangeLogoutPendingRef.current>0);}
  };

  useEffect(() => {
    if (!ready || cloudRole !== 'admin' || readOnly) return;
    if(CENTRAL_API_ENABLED&&(!canViewKamag||scheduleExportOwnerRef.current!==cloudUser.uid))return;
    if (!weeks[wkKey] && !weekConfigs[wkKey] && !weekSetup && dismissedWeekSetupKey !== wkKey) {
      setWeekSetup(weekStart);
      setWeekSetupHours(hours);
      setWeekSetupRotation(rotation);
      setWeekSetupWarehouse(warehouse);
    }
  },[ready,cloudRole,readOnly,wkKey,weeks,weekConfigs,weekSetup,dismissedWeekSetupKey,hours,rotation,warehouse]);

  const showMainBlock=error=>{const code=error?.code||error?.message;setMainBlock(code==='KAMAG_COLLISION'?'Nie można przypisać zmiany – pracownik jest zajęty w tym terminie.':'Nie można potwierdzić dostępności lub zapisu grafiku. Odśwież dane i spróbuj ponownie.');setScheduleConfirmation('');};
  const freshMainAvailability=async(session,key,slots,config)=>{
    const replies=await Promise.all([session.unavailability(key),session.unavailability(plusDays(key,7))]);
    if(replies.some(r=>!Array.isArray(r?.unavailable)))throw new Error('AVAILABILITY_UNAVAILABLE');
    checkMainAvailability(slots,{...config,hours:config?.hours??hours},replies.flatMap(r=>r.unavailable));
  };
  const commitMainWeek=async(key,next,config,authorize=()=>true)=>{
    if(rangeLogoutPendingRef.current||!authorize()){showMainBlock(new Error('REVISION_CONFLICT'));return false;}
    if(!canViewKamag||!cloudSettingsReady||mainWriteLockRef.current||scheduleExportOwnerRef.current!==cloudUser.uid){showMainBlock(new Error('AVAILABILITY_UNAVAILABLE'));return false;}
    const uid=cloudUser.uid,prior=remoteShiftMapByWeekRef.current[key]||{},priorConfig=remoteWeekConfigByWeekRef.current[key]||null;
    const visible=weeksRef.current[key];
    if(!equalMainJson(visible, weeks[key])){showMainBlock(new Error('REVISION_CONFLICT'));return false;}
    const visibleMap=visible?weekToShiftMap(visible,key):{};
    const intended=weekToShiftMap(next,key),candidate={...prior};
    for(const slot of new Set([...Object.keys(visibleMap),...Object.keys(intended)])){
      if(!visible||!equalMainJson(visibleMap[slot],intended[slot])){if(intended[slot])candidate[slot]=intended[slot];else delete candidate[slot];}
    }
    const effectiveConfig=config??priorConfig;
    const candidateWeek=shiftMapToWeek(candidate,emptyWeek(effectiveConfig?.warehouse||currentWeekWarehouse),key);
    const system=effectiveConfig?.hours??hours;
    const validation=validateWeekPlan({config:effectiveConfig,week:candidateWeek,hours:system,times:effectiveConfig?.times??DEFAULT_TIMES[system]});
    if(!validation.ok){const message=weekTimeValidationMessage(validation,system);setMainBlock(message);return false;}
    const patch=confirmedMainPatch(prior,candidate,priorConfig,effectiveConfig);
    if(!Object.keys(patch.slots).length&&!Object.hasOwn(patch,'config'))return true;
    mainWriteLockRef.current=true;setMainWriteBusy(true);setScheduleConfirmation('Grafik oczekuje potwierdzenia serwera.');
    try{
      const session=await openKamagSession(uid);
      if(rangeLogoutPendingRef.current||!authorize())throw new Error('REVISION_CONFLICT');
      await freshMainAvailability(session,key,candidate,config||priorConfig||{hours});
      if(rangeLogoutPendingRef.current||!authorize())throw new Error('REVISION_CONFLICT');
      if(currentCloudUidRef.current!==uid)throw new Error('KAMAG_SESSION_CHANGED');
      const saved=await session.patchMain(key,patch),server=saved?.data,committed=server?.shifts;
      if(saved?.ok!==true||!committed||Object.entries(patch.slots).some(([slot,v])=>!equalMainJson(committed[slot]??null,v))||Object.hasOwn(patch,'config')&&!equalMainJson(server.config,patch.config))throw new Error('SCHEDULE_SAVE_RESPONSE_INCOMPLETE');
      if(currentCloudUidRef.current!==uid)return false;
      if(Number.isSafeInteger(saved.revision))committedRevisionByWeekRef.current[key]=saved.revision;
      remoteShiftMapByWeekRef.current[key]=committed;remoteWeekConfigByWeekRef.current[key]=server.config??null;
      const savedAt=server.updatedAt||saved.updatedAt;cloudUpdatedAtByWeekRef.current[key]=typeof savedAt==='string'?(Date.parse(savedAt)||null):null;
      setWeeks(prev=>({...prev,[key]:shiftMapToWeek(committed,emptyWeek(server.config?.warehouse||currentWeekWarehouse),key)}));
      if(server.config)setWeekConfigs(prev=>({...prev,[key]:server.config}));
      setScheduleConfirmation('');setCloudError('');return true;
    }catch(error){if(currentCloudUidRef.current===uid)showMainBlock(error);return false;}
    finally{mainWriteLockRef.current=false;setMainWriteBusy(false);}
  };
  const setWeek = updater => {
    if(CENTRAL_API_ENABLED){const next=typeof updater==='function'?updater(cloneWeek(weeksRef.current[wkKey]||currentWeek)):updater;return commitMainWeek(wkKey,next,weekConfigs[wkKey]||null);}
    const prior=weeksRef.current[wkKey]||currentWeek,next=typeof updater==='function'?updater(cloneWeek(prior)):updater;
    const validation=validateWeekPlan({config:weekConfigs[wkKey],week:next,hours:currentWeekHours,times:currentWeekTimes});
    if(!validation.ok){notifyScheduleTime('Niespójny grafik',weekTimeValidationMessage(validation,currentWeekHours));return Promise.resolve(false);}
    setWeeks(prev=>({...prev,[wkKey]:next}));return Promise.resolve(true);
  };

  const notifyScheduleTime = (title,message) => {
    if(Platform.OS==='web'&&typeof window!=='undefined'&&typeof window.alert==='function')window.alert(title+'\n'+message);
    else Alert.alert(title,message);
  };
  const weekTimeValidationMessage = (validation,system) => {
    if(validation.reason==='SYSTEM_REQUIRED')return 'Ten tydzień nie ma potwierdzonego wspólnego systemu. Wybierz 8 h, 10 h lub 12 h i potwierdź zgodny plan. Dane nie zostały zmienione.';
    if(validation.reason==='INVALID_SYSTEM')return 'Wybierz system 8 h, 10 h lub 12 h.';
    if(validation.reason==='INVALID_TIME')return 'Wpisz poprawne godziny w formacie HH:MM.';
    const where=Number.isInteger(validation.dayIndex)?' (dzień '+(validation.dayIndex+1)+', zmiana '+validation.slot+')':'';
    return 'Każda zmiana planowana w tym tygodniu musi trwać '+system+' h. Sprawdź godziny'+where+'. Dane nie zostały zmienione.';
  };
  const captureDurationGuard=()=>{
    const base=durationContextRef.current;
    if(!base||rangeLogoutPendingRef.current)return ()=>false;
    const session=base.session,key=base.key,uid=base.uid,epoch=base.epoch;
    const authGeneration=reportIdentityRef.durationGeneration??0,logoutGeneration=rangeLogoutPendingRef.durationGeneration??0;
    if(base.authGeneration!==authGeneration||base.logoutGeneration!==logoutGeneration)return ()=>false;
    const saved=JSON.parse(JSON.stringify({...base,session:null,epoch:null,fingerprint:null}));
    return ()=>{
      const live=durationContextRef.current;
      if(rangeLogoutPendingRef.current||(reportIdentityRef.durationGeneration??0)!==authGeneration||(rangeLogoutPendingRef.durationGeneration??0)!==logoutGeneration||!live||live.readOnly||live.session!==session||live.epoch!==epoch||!equalMainJson(saved,{...live,session:null,epoch:null,fingerprint:null}))return false;
      if(!CENTRAL_API_ENABLED)return true;
      return !!session&&exportSessionRef.current===session&&currentCloudUidRef.current===uid&&
        equalMainJson(saved.config,saved.remoteConfig)&&equalMainJson(saved.remoteConfig,remoteWeekConfigByWeekRef.current[key]||null)&&
        equalMainJson(saved.remoteMap,remoteShiftMapByWeekRef.current[key]||{})&&saved.revision===(committedRevisionByWeekRef.current[key]??null);
    };
  };
  const requireDurationGuard=guard=>{
    if(guard())return true;
    notifyScheduleTime('Grafik zmienił się','Odświeżony tydzień, sesja lub konfiguracja wymaga ponownego potwierdzenia. Niczego nie zapisano.');
    return false;
  };
  const changeHours = h => {
    if(readOnly||!hasSupportedWeekSystem(h))return;
    const same=hasSupportedWeekSystem(currentWeekConfig.hours)&&h===Number(currentWeekHours);
    if(same&&validateWeekPlan({config:currentWeekConfig,week:currentWeek,hours:h,times:currentWeekTimes}).ok)return;
    const proposed=same&&validateWeeklyTimes(currentWeekTimes,h).ok?currentWeekTimes:DEFAULT_TIMES[h];
    const plan=planWeeklyDurationRepair({week:currentWeek,oldTimes:currentWeekTimes,newTimes:proposed,hours:h});
    if(!plan.ok){notifyScheduleTime('Niespójny system godzinowy',weekTimeValidationMessage(plan,h));return;}
    const guard=captureDurationGuard();
    if(!requireDurationGuard(guard))return;
    const cfg={...currentWeekConfig,hours:h,times:{...proposed},rotation:currentWeekConfig.rotation||rotation,warehouse:currentWeekWarehouse};
    const apply=async()=>{
      if(!requireDurationGuard(guard))return false;
      if(CENTRAL_API_ENABLED)return commitMainWeek(wkKey,plan.week,cfg,guard);
      setWeekConfigs(prev=>({...prev,[wkKey]:{...(prev[wkKey]||{}),...cfg}}));
      if(plan.repairs.length)setWeeks(prev=>({...prev,[wkKey]:plan.week}));
      setWeekTimesDraft({...proposed});return true;
    };
    const heading='Tydzień '+wkKey+' · wspólny system '+h+' h dla wszystkich pracowników. Obsada, magazyny, blokady, dni wolne i rozliczenia nie są zmieniane przez naprawę godzin.';
    const defaults=[1,2].filter(slot=>currentWeekTimes['s'+slot]!==proposed['s'+slot]||currentWeekTimes['e'+slot]!==proposed['e'+slot]).map(slot=>'Domyślna zmiana '+slot+': '+currentWeekTimes['s'+slot]+'–'+currentWeekTimes['e'+slot]+' → '+proposed['s'+slot]+'–'+proposed['e'+slot]);
    const changes=plan.changes.map(x=>'Dzień '+(x.dayIndex+1)+', zmiana '+x.slot+(x.locked?' (blokada zachowana)':'')+': '+x.oldStart+'–'+x.oldEnd+' → '+x.start+'–'+x.end);
    if(plan.repairs.length||same){
      setDurationRepairDraft({message:[heading,...defaults,...changes,'Zatwierdzenie zapisze cały poprawiony tydzień atomowo.'].join('\n'),authorize:guard,apply});return;
    }
    const message=[heading,...defaults,...changes,'Potwierdzasz zmianę systemu?'].join('\n');
    if(Platform.OS==='web'&&typeof window!=='undefined'&&typeof window.confirm==='function'){if(window.confirm(message))apply();}
    else Alert.alert('Zmień system całego tygodnia',message,[{text:'Anuluj',style:'cancel'},{text:'Zmień',onPress:apply}]);
  };

  const changeWeekTimes = () => {
    if(readOnly)return;
    const next={...weekTimesDraft},validation=validateWeekPlan({config:currentWeekConfig,week:currentWeek,hours:currentWeekHours,times:next});
    if(!validation.ok){notifyScheduleTime('Niespójne godziny tygodnia',weekTimeValidationMessage(validation,currentWeekHours));return;}
    if(CENTRAL_API_ENABLED){commitMainWeek(wkKey,currentWeek,{...currentWeekConfig,hours:currentWeekHours,times:next,rotation:currentWeekConfig.rotation||rotation,warehouse:currentWeekWarehouse});return;}
    setWeekConfigs(prev=>({...prev,[wkKey]:{...(prev[wkKey]||{}),hours:currentWeekHours,times:next,rotation:prev[wkKey]?.rotation||rotation,warehouse:prev[wkKey]?.warehouse||currentWeekWarehouse}}));
    setWeekTimesDraft(next);
    notifyScheduleTime('Zapisano','Godziny obu zmian zostały zastosowane do całego tygodnia. Obsada i blokady pozostały bez zmian.');
  };

  // Zmiana magazynu tygodnia nie ingeruje w obsadę ani blokady zmian.
  const changeWeekWarehouse = nextWarehouse => {
    if (readOnly || !WAREHOUSES.includes(nextWarehouse) || nextWarehouse === currentWeekWarehouse) return;
    if(CENTRAL_API_ENABLED){const next=cloneWeek(currentWeek);next.forEach(day=>{day.warehouse=nextWarehouse;day.shifts=day.shifts.map(shift=>({...shift,warehouse:nextWarehouse}));});commitMainWeek(wkKey,next,{...currentWeekConfig,hours:currentWeekHours,times:currentWeekTimes,rotation:currentWeekConfig.rotation||rotation,warehouse:nextWarehouse});return;}
    setWeekConfigs(prev=>({...prev,[wkKey]:{
      ...(prev[wkKey]||{}),
      hours:currentWeekHours,
      times:currentWeekTimes,
      rotation:currentWeekConfig.rotation||rotation,
      warehouse:nextWarehouse
    }}));
    setWeeks(prev=>{
      const next=cloneWeek(prev[wkKey] || currentWeek);
      next.forEach(day=>{
        day.warehouse=nextWarehouse;
        day.shifts=(day.shifts||[]).map(shift=>({...shift,warehouse:nextWarehouse}));
      });
      return {...prev,[wkKey]:next};
    });
  };

  const dayHasPassed = dayIndex => {
    const date = addDays(weekStart, dayIndex);
    const now = new Date();
    const today = new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const d = new Date(date.getFullYear(),date.getMonth(),date.getDate());
    return d < today;
  };

  const conditionApplies = (c, person, dayIndex, shiftIndex) => {
    if (c.person && c.person !== person) return false;
    if (c.dayIndex !== undefined && c.dayIndex !== null && Number(c.dayIndex) !== dayIndex) return false;
    if (c.shift && Number(c.shift) !== shiftIndex+1) return false;
    return true;
  };

  const generateAdvancedWeek = () => {
    const result = cloneWeek(currentWeek);
    // Preserve completed days, manual assignments and explicit locked assignments.
    // These are facts, not generator suggestions. The generator may only report
    // rule conflicts against them - it must never silently overwrite them.
    result.forEach((d,di)=>d.shifts.forEach((s,si)=>{
      if (dayHasPassed(di) || s.locked || s.manual) return;
      s.person = null;
    }));

    const slots=[];
    result.forEach((d,di)=>d.shifts.forEach((s,si)=>{
      if (dayHasPassed(di) || s.locked) return;
      // A manually marked OFF vacancy is intentionally reopenable for the
      // generator. A manual replacement remains immutable.
      const autoFillOff = s.off === true && s.person === null && s.manual === true;
      if (s.manual && !autoFillOff) return;
      const forcedOff = conditions.some(c=>c.type==='off' && !c.person && conditionApplies(c,'',di,si));
      if (!forcedOff) slots.push({di,si,offOriginalPerson:s.offOriginalPerson || s.recoverPerson || null});
    }));

    const counts=Object.fromEntries(PERSON_KEYS.map(key=>[key,0]));
    result.forEach((d,di)=>d.shifts.forEach((s,si)=>{ if(s.person) counts[s.person]++; }));

    // Targets must describe the intended clean week, not the current mutable state.
    // Otherwise a locked/historical recovery shift becomes part of the next target
    // and the same recover debt gets added again on every regeneration.
    const baseWeek=generateWeek(currentWeekConfig.rotation || rotation,currentWeekWarehouse);
    const baseTargetCounts=Object.fromEntries(ACTIVE_PERSON_KEYS.map(key=>[key,0]));
    baseWeek.forEach(d=>d.shifts.forEach(s=>{if(s.person) baseTargetCounts[s.person]++;}));

    const targets=Object.fromEntries(ACTIVE_PERSON_KEYS.map(key=>[key,null]));
    conditions.filter(c=>c.type==='count').forEach(c=>{if(c.person && ACTIVE_PERSON_KEYS.includes(c.person)) targets[c.person]=Number(c.value)||0;});
    // Recovery debt is an independent business ledger. The generator is strictly
    // read-only: it may consume the balance when calculating targets, but never
    // creates, settles, clears or edits ledger entries.
    const recoveryBalancesSnapshot={...Object.fromEntries(ACTIVE_PERSON_KEYS.map(key=>[key,0])),...recoveryBalances};
    ACTIVE_PERSON_KEYS.forEach(p=>{
      const baseTarget=targets[p]===null?baseTargetCounts[p]:targets[p];
      const recoveryTarget=Math.max(0,Number(recoveryBalancesSnapshot[p])||0);
      targets[p]=baseTarget+recoveryTarget;
    });

    // Apply hard MUST assignments first. Conflicting MUST/OFF/FORBID rules are reported.
    const mustErrors=[];
    const mustSlots=new Map();
    conditions.filter(c=>c.type==='must').forEach(c=>{
      if(!c.person || c.dayIndex===undefined || !c.shift) return;
      if(!ACTIVE_PERSON_KEYS.includes(c.person)){
        mustErrors.push(`${PEOPLE[c.person]?.name || c.person}: warunek MUST dotyczy zarchiwizowanego pracownika.`);
        return;
      }
      const si=Number(c.shift)-1, di=Number(c.dayIndex), s=result[di]?.shifts?.[si];
      if(!s) return;
      const slotKey=di + '-' + si;
      const previous=mustSlots.get(slotKey);
      if(previous && previous !== c.person){
        mustErrors.push(`${DAYS[di]} ${si+1}: sprzeczne MUST (${PEOPLE[previous].name} / ${PEOPLE[c.person].name})`);
        return;
      }

      // A manual/locked assignment is immutable. If a MUST disagrees with it,
      // surface the contradiction instead of overwriting the user's decision.
      if(s.locked || s.manual || dayHasPassed(di)){
        if(s.person !== c.person){
          mustErrors.push(`${DAYS[di]} ${si+1}: MUST dla ${PEOPLE[c.person].name} koliduje z istniejącą blokadą (${s.person ? PEOPLE[s.person].name : 'wolna zmiana'})`);
        }
        return;
      }

      if(conditions.some(x=>x.type==='off' && conditionApplies(x,c.person,di,si))){
        mustErrors.push(`${PEOPLE[c.person].name}: ${DAYS[di]} ${si+1} ma jednocześnie OFF i MUST`);
        return;
      }
      if(conditions.some(x=>x.type==='forbid' && conditionApplies(x,c.person,di,si))){
        mustErrors.push(`${PEOPLE[c.person].name}: ${DAYS[di]} ${si+1} ma jednocześnie FORBID i MUST`);
        return;
      }
      mustSlots.set(slotKey,c.person);
      s.person=c.person;
    });
    // Validate immutable/manual facts against all hard OFF/FORBID rules.
    // This is intentionally done after MUST processing so partially filled weeks
    // cannot hide a contradiction behind a skipped slot.
    result.forEach((d,di)=>d.shifts.forEach((s,si)=>{
      if(!s.person) return;
      const globalOff = conditions.some(c=>c.type==='off' && !c.person && conditionApplies(c,'',di,si));
      if(globalOff){
        mustErrors.push(`${DAYS[di]} ${si+1}: ${PEOPLE[s.person].name} jest obsadzony mimo globalnego OFF`);
      }
      if(conditions.some(c=>c.type==='off' && conditionApplies(c,s.person,di,si))){
        mustErrors.push(`${PEOPLE[s.person].name}: ${DAYS[di]} ${si+1} ma OFF przy istniejącej obsadzie`);
      }
      if(conditions.some(c=>c.type==='forbid' && conditionApplies(c,s.person,di,si))){
        mustErrors.push(`${PEOPLE[s.person].name}: ${DAYS[di]} ${si+1} łamie NIE MOŻE`);
      }
    }));

    // Rebuild counts after MUST assignments.
    PERSON_KEYS.forEach(p=>{counts[p]=0;});
    result.forEach(d=>d.shifts.forEach(s=>{if(s.person) counts[s.person]++;}));

    // Determine the physical capacity for each person before filling.
    // One employee can receive at most one automatically generated shift per day
    // unless the explicit 24h option allows both shifts.
    // Existing manual/locked/past assignments count toward the target, while only
    // legal, still-open days contribute additional automatic capacity.
    const capacityWarnings=[];
    const effectiveTargets={...targets};
    ACTIVE_PERSON_KEYS.forEach(p=>{
      const availableSlots=slots.filter(slot=>{
        const {di,si}=slot;
        const slotState=result[di].shifts[si];
        if (slotState.person) return false;
        if (!canAssignPersonToDay(result[di].shifts,p,allow24h)) return false;
        if (conditions.some(c=>c.type==='off' && conditionApplies(c,p,di,si))) return false;
        if (conditions.some(c=>c.type==='forbid' && conditionApplies(c,p,di,si))) return false;
        if (slot.offOriginalPerson && p===slot.offOriginalPerson) return false;
        return true;
      });
      const maxAvailable=counts[p]+maxAdditionalAssignments(
        availableSlots.map(slot=>({dayIndex:slot.di,shiftIndex:slot.si})),
        allow24h
      );
      const requestedTarget=targets[p];
      if(requestedTarget!==null && requestedTarget>maxAvailable){
        effectiveTargets[p]=Math.max(counts[p],Math.min(requestedTarget,maxAvailable));
        capacityWarnings.push(
          `${PEOPLE[p].name}: wymagane ${requestedTarget} zmian, możliwe maksymalnie ${maxAvailable}. Zaplanowano ${effectiveTargets[p]}.`
        );
      } else if(requestedTarget!==null){
        effectiveTargets[p]=Math.max(counts[p],requestedTarget);
      }
    });

    // Fill remaining slots using the effective targets, respecting soft capacity
    // limits and hard prohibitions. The clipped value is the real plan target; the
    // raw target is only an upper bound for the weekly demand model.
    for (const slot of slots) {
      const s=result[slot.di].shifts[slot.si];
      if (s.person) continue;
      const candidates=ACTIVE_PERSON_KEYS.filter(person=>{
        if(conditions.some(c=>c.type==='off' && conditionApplies(c,person,slot.di,slot.si))) return false;
        if(conditions.some(c=>c.type==='forbid' && conditionApplies(c,person,slot.di,slot.si))) return false;
        // Never send the employee back onto the exact OFF vacancy they created.
        if(slot.offOriginalPerson && person === slot.offOriginalPerson) return false;
        const effectiveTarget = effectiveTargets[person] ?? targets[person];
        if(effectiveTarget !== null && counts[person] >= effectiveTarget) return false;
        // Don't put the same person twice in a day unless explicitly forced.
        if(!canAssignPersonToDay(result[slot.di].shifts,person,allow24h)) return false;
        return true;
      });
      candidates.sort((a,b)=>{
        const ta=targets[a]===null?999:targets[a], tb=targets[b]===null?999:targets[b];
        const pa=conditions.some(c=>c.type==='prefer' && conditionApplies(c,a,slot.di,slot.si))?1:0;
        const pb=conditions.some(c=>c.type==='prefer' && conditionApplies(c,b,slot.di,slot.si))?1:0;
        return (pb-pa) || ((counts[a]/Math.max(1,ta))-(counts[b]/Math.max(1,tb)));
      });
      if(candidates.length){
        s.person=candidates[0];
        s.manual=false;
        // Keep the OFF metadata so the administrator can see why this slot
        // was reopened, but the assigned replacement becomes the active person.
        counts[candidates[0]]++;
      }
    }
    const unmet=[];
    Object.entries(effectiveTargets).forEach(([p,target])=>{if(target!==null && counts[p]!==target) unmet.push(`${PEOPLE[p].name}: ${counts[p]}/${target} zmian`);});
    const forbiddenBroken=[];
    result.forEach((d,di)=>d.shifts.forEach((s,si)=>{
      if(s.person && conditions.some(c=>c.type==='forbid' && conditionApplies(c,s.person,di,si))) forbiddenBroken.push(`${PEOPLE[s.person].name}: ${DAYS[di]} ${si+1}`);
    }));
    if(mustErrors.length || unmet.length || forbiddenBroken.length){
      Alert.alert('Nie udało się spełnić wszystkich warunków', [...mustErrors,...unmet,...forbiddenBroken].join('\n') || 'Spróbuj zmienić warunki.');
      return null;
    }
    if(capacityWarnings.length){
      Alert.alert(
        'Grafik wygenerowany z ostrzeżeniem',
        ['Nie udało się zaplanować wszystkich wymaganych zmian.',...capacityWarnings].join('\n')
      );
    }
    // Apply requested replacement for days off.
    result.forEach((d,di)=>d.shifts.forEach((s,si)=>{
      if(s.person===null) s.manual=false;
    }));
    return result;
  };

  const validateGeneratedWeek = (result, sourceWeek) => {
    const errors=[];
    if (!Array.isArray(result)) return ['Generator zwrócił nieprawidłowy grafik.'];
    result.forEach((day,di)=>{
      (day?.shifts || []).forEach((shift,si)=>{
        const original=sourceWeek?.[di]?.shifts?.[si];
        if (original && (original.locked || original.manual) && original.person !== shift.person) errors.push(`Niedozwolone nadpisanie ręcznej/blokowanej zmiany: ${DAYS[di]} / zmiana ${si+1}`);
        if (!shift.person) return;
        if (conditions.some(c=>c.type==='off' && conditionApplies(c,shift.person,di,si))) errors.push(`OFF konflikt: ${PEOPLE[shift.person]?.name || shift.person} w ${DAYS[di]} / zmiana ${si+1}`);
        if (conditions.some(c=>c.type==='forbid' && conditionApplies(c,shift.person,di,si))) errors.push(`FORBID konflikt: ${PEOPLE[shift.person]?.name || shift.person} w ${DAYS[di]} / zmiana ${si+1}`);
      });
    });
    conditions.filter(c=>c.type==='must' && c.person && c.dayIndex!==undefined && c.shift!==undefined).forEach(c=>{
      const di=Number(c.dayIndex), si=Number(c.shift)-1, target=result?.[di]?.shifts?.[si];
      if (target && target.person !== c.person) errors.push(`MUST konflikt: ${DAYS[di]} / zmiana ${si+1}`);
    });
    return [...new Set(errors)];
  };

  const regenerate = () => {
    if (readOnly) return;
    const proposed={...weekTimesDraft},validation=validateWeekPlan({config:currentWeekConfig,week:currentWeek,hours:currentWeekHours,times:proposed});
    if(!validation.ok){notifyScheduleTime('Generator wstrzymany',weekTimeValidationMessage(validation,currentWeekHours));return;}
    const guard=captureDurationGuard();
    const applyGenerated=()=>{
      if(!requireDurationGuard(guard))return;
      const generated=generateAdvancedWeek();
      if(!generated) return;
      const errors=validateGeneratedWeek(generated,currentWeek);
      if(errors.length){
        Alert.alert('Nieprawidłowy grafik',errors.join('\n'));
        return;
      }
      const result=validateWeeklyTimes(proposed,currentWeekHours,generated);
      if(!result.ok){notifyScheduleTime('Nieprawidłowy grafik',weekTimeValidationMessage(result,currentWeekHours));return;}
      const cfg={...currentWeekConfig,hours:currentWeekHours,rotation:currentWeekConfig.rotation||rotation,warehouse:currentWeekWarehouse,times:proposed};
      if(CENTRAL_API_ENABLED)commitMainWeek(wkKey,generated,cfg,guard);
      else{setWeekConfigs(prev=>({...prev,[wkKey]:cfg}));setWeeks(prev=>({...prev,[wkKey]:generated}));}
    };
    const prompt='Generator uwzględni blokady, dni wolne oraz ustawione warunki. Zapis wymaga potwierdzenia serwera.';
    // react-native-web Alert.alert is a no-op; preserve explicit confirmation
    // rather than bypassing the generator's collision validation path on WWW.
    if(Platform.OS==='web'&&typeof window!=='undefined'&&typeof window.confirm==='function'){
      if(window.confirm('Wygenerować grafik? '+prompt))applyGenerated();
      return;
    }
    Alert.alert('Wygenerować grafik?',prompt,[{text:'Anuluj',style:'cancel'},{text:'Generuj',onPress:applyGenerated}]);
  };

  const updateShift = (dayIndex,shiftIndex,patch) => {
    if (readOnly) return;
    return setWeek(w => w.map((day,di) => di !== dayIndex ? day : ({
      ...day,
      shifts:(day.shifts || []).map((shift,si) => si !== shiftIndex ? shift : ({
        ...shift,
        ...patch,
        manual:true
      }))
    })));
  };

  const openShiftEditor = (dayIndex,shiftIndex) => {
    const shift=currentWeek[dayIndex]?.shifts?.[shiftIndex];
    if(!shift || readOnly) return;
    const slot=shiftIndex+1;
    setEditShiftTimesDraft({
      start:shift.startTime || (slot===1?currentWeekTimes.s1:currentWeekTimes.s2),
      end:shift.endTime || (slot===1?currentWeekTimes.e1:currentWeekTimes.e2)
    });
    setEdit({dayIndex,shiftIndex});
  };

  const saveShiftTimes = async () => {
    if(!edit || readOnly) return;
    if(hasPlannedShifts(currentWeek)&&!hasSupportedWeekSystem(currentWeekConfig.hours)){notifyScheduleTime('Brak potwierdzonego systemu',weekTimeValidationMessage({reason:'SYSTEM_REQUIRED'},currentWeekHours));return;}
    const {start,end}=editShiftTimesDraft,validation=validateShiftLength(start,end,currentWeekHours);
    if(!validation.ok){notifyScheduleTime('Niespójne godziny zmiany',weekTimeValidationMessage(validation,currentWeekHours));return;}
    if(await updateShift(edit.dayIndex,edit.shiftIndex,{startTime:start,endTime:end}))setEdit(null);
  };

  const resetShiftTimes = async () => {
    if(!edit || readOnly) return;
    if(!await updateShift(edit.dayIndex,edit.shiftIndex,{startTime:null,endTime:null}))return;
    const slot=edit.shiftIndex+1;
    setEditShiftTimesDraft({start:slot===1?currentWeekTimes.s1:currentWeekTimes.s2,end:slot===1?currentWeekTimes.e1:currentWeekTimes.e2});
  };

  const removeShift = (dayIndex,shiftIndex) => {
    if (readOnly) return;
    return updateShift(dayIndex,shiftIndex,{person:null});
  };

  const toggleLock = (dayIndex,shiftIndex) => {
    if (readOnly) return;
    setWeek(w => w.map((day,di) => di !== dayIndex ? day : ({
      ...day,
      shifts:(day.shifts || []).map((shift,si) => si !== shiftIndex ? shift : ({
        ...shift,
        locked:!shift.locked
      }))
    })));
  };

  const openOff = (dayIndex,shiftIndex) => {
    if(readOnly) return;
    const sh=currentWeek[dayIndex]?.shifts?.[shiftIndex];
    setOffMode('plain'); setOffReplacement(''); setOffModal({dayIndex,shiftIndex,person:sh?.person||null});
  };

  const appendRecoveryLedger = (person, delta, reason, meta={}) => {
    if (!person || !PERSON_KEYS.includes(person) || !Number.isFinite(Number(delta)) || Number(delta) === 0) return;
    setRecoveryLedger(prev => [{id:`${Date.now()}-${Math.random().toString(36).slice(2,10)}`,person,delta:Number(delta),reason,...meta,createdAt:new Date().toISOString()},...prev].slice(0,500));
  };

  const confirmRecovery = person => {
    if (readOnly || !PERSON_KEYS.includes(person)) return;
    if (recoveryConfirmLockRef.current[person]) return;
    const current = Number(recoveryBalances[person]) || 0;
    if (current <= 0) return;
    recoveryConfirmLockRef.current[person] = true;
    setRecoveryBalances(prev => ({...prev,[person]:Math.max(0,(Number(prev[person])||0)-1)}));
    appendRecoveryLedger(person,-1,'recovery-confirmed');
    setTimeout(() => {
      recoveryConfirmLockRef.current[person] = false;
    }, 0);
  };

  const adjustRecoveryBalance = (person, delta, reasonText='') => {
    if (readOnly || !PERSON_KEYS.includes(person)) return;
    const change = Number(delta);
    if (!Number.isFinite(change) || change === 0) return;
    const current = Number(recoveryBalances[person]) || 0;
    const next = Math.max(0,current + change);
    const applied = next - current;
    if (applied === 0) return;
    setRecoveryBalances(prev => ({...prev,[person]:next}));
    appendRecoveryLedger(person,applied,'manual-correction',{metaReason:reasonText});
  };

  const saveOff = async () => {
    if(!offModal||readOnly||offSaveLockRef.current||mainWriteLockRef.current) return;
    const {dayIndex,shiftIndex}=offModal;
    const previousShift=currentWeek[dayIndex]?.shifts?.[shiftIndex] || null;
    const previousRecoveryPerson = previousShift?.off === true && previousShift?.offMode === 'recover'
      ? (previousShift.offOriginalPerson || previousShift.recoverPerson || null)
      : null;
    // When editing an existing recovery OFF, the debt belongs to the original
    // employee, not to a replacement currently displayed in the shift.
    const recoveryPerson = offMode === 'recover'
      ? (previousRecoveryPerson || previousShift?.person || null)
      : null;
    if(CENTRAL_API_ENABLED&&db&&cloudUser){
      // The central writer computes recovery deltas and checks KAMAG collision
      // in the same transaction. Do not enqueue an optimistic schedule or
      // mutate the ledger before the atomic response has been confirmed.
      const weekKey=wkKey,ownerUid=cloudUser.uid;
      const slotKey=`shift_${weekDateKey(weekKey,dayIndex)}_${shiftIndex+1}`;
      const prior=remoteShiftMapByWeekRef.current[weekKey]?.[slotKey];
      if(!prior||scheduleExportOwnerRef.current!==ownerUid||cloudDirtyRef.current||cloudSettingsDirtyRef.current||
        Object.values(localDirtyShiftKeysRef.current).some(keys=>keys.length>0)||Object.keys(localDirtyWeekConfigRef.current).length){
        showMainBlock(new Error('AVAILABILITY_UNAVAILABLE'));
        setOffModal(null);
        return;
      }
      const serverPreviousRecovery=prior.off===true&&prior.offMode==='recover'?(prior.offOriginalPerson||prior.recoverPerson||null):null;
      const serverRecovery=offMode==='recover'?(serverPreviousRecovery||prior.person||null):null;
      const offFields={person:offReplacement||null,off:true,offMode,replacement:offReplacement||null,
        offOriginalPerson:serverRecovery,recoverPerson:serverRecovery,manual:true};
      offSaveLockRef.current=true;mainWriteLockRef.current=true;setMainWriteBusy(true);setOffSaveBusy(true);
      setScheduleConfirmation('Wolne oczekuje potwierdzenia serwera.');
      try{
        const session=await openKamagSession(ownerUid),candidate={...remoteShiftMapByWeekRef.current[weekKey],[slotKey]:{...prior,...offFields}};
        await freshMainAvailability(session,weekKey,candidate,remoteWeekConfigByWeekRef.current[weekKey]||{hours});
        if(currentCloudUidRef.current!==ownerUid)return;
        const saved=await session.patchMain(weekKey,{slots:{[slotKey]:{...prior,...offFields}},expectedSlots:{[slotKey]:prior},createIfMissing:false,recoveryChange:true});
        if(currentCloudUidRef.current!==ownerUid)return;
        const serverData=saved?.data,serverShifts=serverData?.shifts,committed=serverShifts?.[slotKey];
        if(!committed||!Object.entries(offFields).every(([key,value])=>committed[key]===value)||
          !saved.recoveryBalances||typeof saved.recoveryBalances!=='object'||Array.isArray(saved.recoveryBalances)||!Array.isArray(saved.recoveryLedger)||
          !Number.isSafeInteger(saved.settingsRevision)||saved.settingsRevision<0){
          throw new Error('SCHEDULE_SAVE_RESPONSE_INCOMPLETE');
        }
        if(Number.isSafeInteger(saved.revision))committedRevisionByWeekRef.current[weekKey]=saved.revision;
        remoteShiftMapByWeekRef.current[weekKey]=serverShifts;
        if(Object.prototype.hasOwnProperty.call(serverData,'config'))remoteWeekConfigByWeekRef.current[weekKey]=serverData.config??null;
        cloudApplying.current=true;
        setWeeks(prev=>({...prev,[weekKey]:shiftMapToWeek(serverShifts,emptyWeek(serverData?.config?.warehouse||currentWeekWarehouse),weekKey)}));
        cloudSettingsApplyingRef.current=true;
        remoteSettingsRevisionRef.current=saved.settingsRevision;
        setRecoveryBalances(normalizeRecoveryBalances(saved.recoveryBalances,PERSON_KEYS));
        setRecoveryLedger(normalizeRecoveryLedger(saved.recoveryLedger,PERSON_KEYS));
        setScheduleConfirmation('');setCloudError('');setOffModal(null);
      }catch(e){
        if(currentCloudUidRef.current===ownerUid){
          showMainBlock(e);
          // Preserve no optimistic mutation on failure; close the dialog so the
          // neutral warning remains visible on both Android and WWW.
          setOffModal(null);
        }
      }finally{offSaveLockRef.current=false;mainWriteLockRef.current=false;setMainWriteBusy(false);setOffSaveBusy(false);}
      return;
    }
    setWeek(w=>{
      const sh=w[dayIndex].shifts[shiftIndex];
      sh.person=offReplacement || null;
      sh.off=true;
      sh.offMode=offMode;
      sh.replacement=offReplacement||null;
      sh.offOriginalPerson=recoveryPerson || null;
      sh.recoverPerson=recoveryPerson || null;
      sh.manual=true;
      return w;
    });
    if (previousRecoveryPerson && previousRecoveryPerson !== recoveryPerson) {
      const currentDebt=Number(recoveryBalances[previousRecoveryPerson])||0;
      if (currentDebt > 0) {
        setRecoveryBalances(prev => ({...prev,[previousRecoveryPerson]:Math.max(0,(Number(prev[previousRecoveryPerson])||0)-1)}));
        appendRecoveryLedger(previousRecoveryPerson,-1,'off-recover-reverted',{dayIndex,shiftIndex});
      }
    }
    if (offMode === 'recover' && recoveryPerson && previousRecoveryPerson !== recoveryPerson) {
      setRecoveryBalances(prev => ({...prev,[recoveryPerson]:(Number(prev[recoveryPerson])||0)+1}));
      appendRecoveryLedger(recoveryPerson,1,'off-recover',{dayIndex,shiftIndex});
    }
    if(offReplacement){
      Alert.alert(CENTRAL_API_ENABLED?'Zastępstwo lokalne':'Zastępstwo zapisane',CENTRAL_API_ENABLED?'Zastępstwo wymaga potwierdzenia serwera.':`${PEOPLE[offReplacement].name} zastępuje na tej zmianie.`);
    }
    setOffModal(null);
  };

  const swapModalCurrent=entry=>!!entry&&swapModalRef.current===entry&&entry.scope===globalReadScopeRef.current&&entry.generation===globalReadGeneration()&&entry.weekKey===swapWeekRef.current&&entry.weekEpoch===swapWeekEpochRef.current&&!rangeLogoutPendingRef.current&&!guestModeRef.current;
  const setSwapModal=value=>{if(value===null)swapModalRef.current=null;setSwapModalState(value);};
  const openSwapProposal=(dayIndex,shiftIndex,person)=>{
    if(swapSubmitRef.current||!cloudUser||!globalReadCurrent()||guestModeRef.current||swapWeekRef.current!==wkKey||swapWeekEpochRef.current!==swapWeekEpoch)return;
    const value={dayIndex,shiftIndex,person};
    swapModalRef.current={value,scope:globalReadScope,generation:globalReadGeneration(),weekKey:wkKey,weekEpoch:swapWeekEpoch,failed:false};
    setSwapError('');setSwapNotice(null);setSwapTarget('');setSwapTargetDay(0);setSwapTargetShift(1);setSwapModal(value);
  };
  const closeSwapProposal=()=>{if(swapSubmitRef.current)return;setSwapModal(null);setSwapError('');setSwapTarget('');};
  const swapModalVisible=swapModalRef.current?.value===swapModal&&swapModalCurrent(swapModalRef.current);
  useEffect(()=>{if(swapModal&&!swapModalVisible&&!swapBusy)closeSwapProposal();},[swapModal,swapModalVisible,swapBusy]);

  const submitSwap = async () => {
    const entry=swapModalRef.current;
    if(swapSubmitRef.current||entry?.failed||!swapModalCurrent(entry)||entry.value!==swapModal||!swapTarget||!cloudUser)return;
    const sourceDay=Number(swapModal.dayIndex);
    const sourceShift=Number(swapModal.shiftIndex)+1;
    if(sourceDay === Number(swapTargetDay) && sourceShift === Number(swapTargetShift)){
      Alert.alert('Nieprawidłowa zamiana','Nie można zaproponować zamiany zmiany z nią samą.');
      return;
    }
    const sourceShiftData=currentWeek[sourceDay]?.shifts?.[sourceShift-1];
    if(!sourceShiftData || !sourceShiftData.person){
      Alert.alert('Nieprawidłowa zamiana','Zmiana, z której tworzysz propozycję, nie ma przypisanego pracownika.');
      return;
    }
    if(cloudRole !== 'admin' && (sourceShiftData.person !== myPerson || swapModal.person !== myPerson)){
      Alert.alert('Nieprawidłowa zamiana','Pracownik może proponować zamianę tylko ze swojej zmiany.');
      return;
    }
    const targetShift=currentWeek[swapTargetDay]?.shifts?.[swapTargetShift-1];
    if(!targetShift || targetShift.person!==swapTarget){
      Alert.alert('Nieprawidłowa zamiana','Wybierz zmianę, na której wybrany pracownik faktycznie pracuje.');
      return;
    }
        const proposal={
      fromUid:cloudUser.uid,
      fromEmail:cloudUser.email || '',
      weekKey:wkKey,
      fromPerson:swapModal.person || null,
      fromDay:swapModal.dayIndex,
      fromShift:swapModal.shiftIndex+1,
      fromExpectedPerson:swapModal.person || null,
      toPerson:swapTarget,
      toDay:swapTargetDay,
      toShift:swapTargetShift,
      toExpectedPerson:swapTarget,
      status:'pending',
      createdAt:new Date().toISOString()
    };
    const ticket={entry};swapSubmitRef.current=ticket;setSwapBusy(true);setSwapError('');
    const current=()=>swapSubmitRef.current===ticket&&swapModalCurrent(entry);
    try {
      if(CENTRAL_API_ENABLED && db){
        const result=await api('/store/proposals',{method:'POST',body:{payload:proposal},authorize:current});
        if(!current())return;
        if(result?.ok!==true||typeof result.id!=='string'||!result.id)throw new Error('PROPOSAL_UNCONFIRMED');
      }else if(current())setProposals(p=>[{id:`${Date.now()}`,...proposal},...p]);
      if(!current())return;
      setSwapNotice({scope:entry.scope,generation:entry.generation,weekKey:entry.weekKey,weekEpoch:entry.weekEpoch,text:'Propozycja zamiany czeka na zatwierdzenie administratora.'});
      setSwapModal(null);setSwapTarget('');
      Alert.alert('Wysłano','Propozycja zamiany czeka na zatwierdzenie administratora.');
    }catch(e){if(current()){
      // A lost response is not proof that the server did not commit. Do not
      // retry this draft automatically or offer a second tap on the same form.
      entry.failed=true;
      const message='Nie udało się potwierdzić wysłania propozycji. Sprawdź listę propozycji przed ponowną próbą.';
      setSwapError(message);setCloudError(message);
    }}finally{if(swapSubmitRef.current===ticket){swapSubmitRef.current=null;setSwapBusy(false);}}
  };

  const approveProposal = async proposal => {
    if(readOnly || proposal.status !== 'pending') return;
    const proposalWeekKey=proposal.weekKey || wkKey;
    const proposalWeek=weeks[proposalWeekKey];
    if(!proposalWeek){
      Alert.alert('Nie można','Tydzień z propozycji zamiany nie jest już dostępny.');
      return;
    }
    const fromDay=Number(proposal.fromDay), toDay=Number(proposal.toDay);
    const fromShift=Number(proposal.fromShift), toShift=Number(proposal.toShift);
    const a=proposalWeek[fromDay]?.shifts?.[fromShift-1];
    const b=proposalWeek[toDay]?.shifts?.[toShift-1];
    const expectedA=proposal.fromExpectedPerson ?? proposal.fromPerson ?? null;
    const expectedB=proposal.toExpectedPerson ?? proposal.toPerson ?? null;
    const aMatches=a && a.person===expectedA;
    const bMatches=b && b.person===expectedB;
    if(!a || !b || !aMatches || !bMatches){
      Alert.alert('Propozycja nieaktualna','Grafik zmienił się od czasu wysłania propozycji. Zamiana nie została wykonana.');
      return;
    }
    if(a.locked || b.locked){
      Alert.alert('Nie można','Jedna ze zmian jest zablokowana.');
      return;
    }
    if(CENTRAL_API_ENABLED&&mainWriteLockRef.current){showMainBlock(new Error('AVAILABILITY_UNAVAILABLE'));return;}
    if(CENTRAL_API_ENABLED){mainWriteLockRef.current=true;setMainWriteBusy(true);}
    const swapOwner=cloudUser?.uid;
    try {
      if(CENTRAL_API_ENABLED && db) {
        const fromKey=`shift_${weekDateKey(proposalWeekKey,fromDay)}_${fromShift}`,toKey=`shift_${weekDateKey(proposalWeekKey,toDay)}_${toShift}`;
        const session=await openKamagSession(swapOwner),prior=remoteShiftMapByWeekRef.current[proposalWeekKey]||{},x=prior[fromKey],y=prior[toKey];
        if(!x||!y||x.person!==expectedA||y.person!==expectedB)throw new Error('REVISION_CONFLICT');
        const candidate={...prior,[fromKey]:{...x,person:y.person},[toKey]:{...y,person:x.person}};
        await freshMainAvailability(session,proposalWeekKey,candidate,remoteWeekConfigByWeekRef.current[proposalWeekKey]||{hours});
        if(currentCloudUidRef.current!==swapOwner)return;
        const approval=await session.approve(proposal.id,{weekId:proposalWeekKey,fromKey,toKey});
        if(currentCloudUidRef.current!==swapOwner)return;
        const freshMap=approval?.schedule?.shifts&&typeof approval.schedule.shifts==='object'?approval.schedule.shifts:null;
        if(approval?.ok!==true||!freshMap||freshMap[fromKey]?.person!==y.person||freshMap[toKey]?.person!==x.person)throw new Error('SCHEDULE_SAVE_RESPONSE_INCOMPLETE');
        else{
          remoteShiftMapByWeekRef.current[proposalWeekKey]=freshMap;
          if(Object.prototype.hasOwnProperty.call(approval.schedule,'config'))remoteWeekConfigByWeekRef.current[proposalWeekKey]=approval.schedule.config??null;
          const stamp=approval.schedule.updatedAt||approval.updatedAt;
          cloudUpdatedAtByWeekRef.current[proposalWeekKey]=typeof stamp==='string'?(Date.parse(stamp)||null):(stamp?.toMillis?.()??null);
          const committedWeek=shiftMapToWeek(freshMap,proposalWeek,proposalWeekKey);
          setWeeks(prev=>({...prev,[proposalWeekKey]:committedWeek}));
          const remaining=new Set(localDirtyShiftKeysRef.current[proposalWeekKey]||[]);
          remaining.delete(fromKey);remaining.delete(toKey);
          localDirtyShiftKeysRef.current[proposalWeekKey]=Array.from(remaining);
          cloudDirtyRef.current=Object.values(localDirtyShiftKeysRef.current).some(keys=>keys.length>0)||Object.keys(localDirtyWeekConfigRef.current).length>0;
        }
        setProposals(p=>p.map(item=>item.id===proposal.id?{...item,status:'approved'}:item));
      } else {
        const source=weeks[proposalWeekKey];
        if(!source) throw new Error('schedule-missing');
        const next=cloneWeek(source);
        const x=next[fromDay]?.shifts?.[fromShift-1], y=next[toDay]?.shifts?.[toShift-1];
        if(!x || !y || x.person!==expectedA || y.person!==expectedB || x.locked || y.locked) {
          Alert.alert('Propozycja nieaktualna','Grafik zmienił się od czasu wysłania propozycji. Zamiana nie została wykonana.');
          return;
        }
        const xp=x.person; x.person=y.person; y.person=xp; x.manual=true; y.manual=true;
        setWeeks(prev=>({...prev,[proposalWeekKey]:next}));
        setProposals(p=>p.map(item=>item.id===proposal.id?{...item,status:'approved'}:item));
      }
    } catch(e){showMainBlock(e);}finally{if(CENTRAL_API_ENABLED){mainWriteLockRef.current=false;setMainWriteBusy(false);}}
  };

  const rejectProposal = async id => {
    if (readOnly) return;
    try {
      if(CENTRAL_API_ENABLED && db) {
        await apiRejectProposal(id);
        setProposals(p=>p.map(x=>x.id===id&&x.status==='pending'?{...x,status:'rejected'}:x));
      } else {
        setProposals(p=>p.map(x=>x.id===id && x.status==='pending'?{...x,status:'rejected'}:x));
      }
    } catch(e){setCloudError('Nie udało się odrzucić propozycji. Kod: ' + (e?.code || e?.message || 'unknown'));}
  };

  const changeRotation = k => {
    if(readOnly||rangeLogoutPendingRef.current)return;
    const existingConfig=weekConfigs[wkKey];
    if(!hasSupportedWeekSystem(existingConfig?.hours)){openWeekSetup(weekStart);return;}
    const currentRotation=existingConfig.rotation||rotation;
    if(k===currentRotation)return;
    const next=weeks[wkKey]?cloneWeek(currentWeek):generateWeek(k,currentWeekWarehouse);
    if(weeks[wkKey])next.forEach(d=>d.shifts.forEach(s=>{if(!s.manual&&!s.locked&&s.person==='P')s.person='M';else if(!s.manual&&!s.locked&&s.person==='M')s.person='P';}));
    const validation=validateWeekPlan({config:existingConfig,week:next,hours:existingConfig.hours,times:currentWeekTimes});
    if(!validation.ok){notifyScheduleTime('Niespójny grafik',weekTimeValidationMessage(validation,existingConfig.hours));return;}
    const cfg={...existingConfig,rotation:k,times:currentWeekTimes,warehouse:existingConfig.warehouse||currentWeekWarehouse};
    if(CENTRAL_API_ENABLED){commitMainWeek(wkKey,next,cfg);return;}
    setRotation(k);
    setWeekConfigs(prev=>({...prev,[wkKey]:cfg}));
    setWeeks(prev=>({...prev,[wkKey]:next}));
  };

  const openWeekSetup = next => {
    if(CENTRAL_API_ENABLED&&(!canViewKamag||scheduleExportOwnerRef.current!==cloudUser.uid)){showMainBlock(new Error('AVAILABILITY_UNAVAILABLE'));return;}
    setWeekSetup(next);
    const key=iso(next), cfg=weekConfigs[key];
    setWeekSetupHours(cfg?.hours || 10);
    setWeekSetupRotation(cfg?.rotation || rotation);
    setWeekSetupWarehouse(cfg?.warehouse || warehouse);
  };
  const confirmWeekSetup = async () => {
    if(!weekSetup || readOnly) return;
    const setupDate = weekSetup instanceof Date ? weekSetup : new Date(weekSetup?.weekStart || weekSetup);
    if (Number.isNaN(setupDate.getTime())) return;
    const key=iso(setupDate);
    const cfg={hours:weekSetupHours,rotation:weekSetupRotation,warehouse:weekSetupWarehouse,times:DEFAULT_TIMES[weekSetupHours]};
    const validation=validateWeeklyTimes(cfg.times,cfg.hours,weeks[key]||generateWeek(weekSetupRotation,weekSetupWarehouse));
    if(!validation.ok){notifyScheduleTime('Nieprawidłowy tydzień',weekTimeValidationMessage(validation,cfg.hours));return;}
    if(CENTRAL_API_ENABLED){if(await commitMainWeek(key,weeks[key]||generateWeek(weekSetupRotation,weekSetupWarehouse),cfg)){setWeekStart(setupDate);setDismissedWeekSetupKey(key);setWeekSetup(null);}return;}
    setWeekConfigs(prev=>({...prev,[key]:cfg}));
    setHours(weekSetupHours);
    setRotation(weekSetupRotation);
    setWarehouse(weekSetupWarehouse);
    setTimes(DEFAULT_TIMES[weekSetupHours]);
    setWeeks(prev=>({...prev,[key]:prev[key]||generateWeek(weekSetupRotation,weekSetupWarehouse)}));
    setWeekStart(weekSetup);
    setDismissedWeekSetupKey(key);
    setWeekSetup(null);
  };
  const moveWeek = n => { const next=addDays(weekStart,n*7); const key=iso(next); if(weeks[key]||weekConfigs[key]) { setWeekStart(next); return; } const currentKey=iso(monday(new Date())); const nextKey=iso(addDays(monday(new Date()),7)); if(cloudRole==='admin' && !readOnly && (key===currentKey || key===nextKey)) openWeekSetup(next); else setWeekStart(next); };
  const todayWeek = () => { const next=monday(new Date()); const key=iso(next); if(weeks[key]||weekConfigs[key]) setWeekStart(next); else if(cloudRole==='admin' && !readOnly) openWeekSetup(next); else setWeekStart(next); };

  const totals = useMemo(() => {
    const createTotals = () => ({shifts:0,hours:0,money:0});
    const result = {all:createTotals()};
    Object.keys(PEOPLE).forEach(key => { result[key]=createTotals(); });
    currentWeek.forEach(day => (day?.shifts || []).forEach(shift => {
      if (!shift?.person) return;
      if (!result[shift.person]) result[shift.person]=createTotals();
      result.all.shifts++;
      result.all.hours += currentWeekHours;
      const rate = RATES[currentWeekHours] ?? RATES[10];
      result.all.money += rate;
      result[shift.person].shifts++;
      result[shift.person].hours += currentWeekHours;
      result[shift.person].money += rate;
    }));
    return result;
  },[currentWeek,currentWeekHours,PEOPLE]);

  const newWeek = () => moveWeek(1);

  const resetAll = () => {
    if (readOnly) return;
    if(CENTRAL_API_ENABLED){setMainBlock('Wspólny grafik nie może zostać wyczyszczony lokalnym resetem.');return;}
    Alert.alert('Wyczyścić dane?','Usunie zapisane grafiki i ustawienia tej aplikacji.',[
      {text:'Anuluj',style:'cancel'},
      {text:'Wyczyść',style:'destructive',onPress:async()=>{
        try {
          if (locationTracking || cloudRole === 'locator') {
            await stopVehicleLocationTracking();
          }
          await cancelReportNotifications();
        } catch (error) {
          console.error('Nie udało się zatrzymać usług przed resetem danych:', error);
          Alert.alert('Nie wyczyszczono danych','Nie udało się bezpiecznie zatrzymać GPS lub powiadomień. Spróbuj ponownie.');
          return;
        }
        await Promise.all([
          AsyncStorage.removeItem(KEY),
          AsyncStorage.removeItem(LEGACY_KEY),
          AsyncStorage.removeItem(REPORT_PREFS_KEY),
          AsyncStorage.removeItem(REPORT_NOTIFICATION_IDS_KEY),
          AsyncStorage.removeItem(REPORT_LAST_HANDLED_NOTIFICATION_KEY),
          AsyncStorage.removeItem(REPORT_HISTORY_KEY),
          AsyncStorage.removeItem(REMEMBER_LOGIN_KEY),
          AsyncStorage.removeItem(LOCATION_CONFIG_KEY)
        ]);
        setWeeks({});
        setWeekConfigs({});
        setAutoGenerateWeeks(false);
        setPin('');
        setPinEnabled(false);
        setHours(10);
        setRotation('P');
        setWarehouse('PNT B');
        setTimes(DEFAULT_TIMES[10]);
        setDark(true);
        setCustomPeople({});
         setPersonColors({P:DEFAULT_PEOPLE.P.color,M:DEFAULT_PEOPLE.M.color,L:DEFAULT_PEOPLE.L.color});
        setConditions([...DEFAULT_BUSINESS_CONDITIONS]);
        setProposals([]);
        setMyPerson('P');
        setVehicleRegistration('');
        setReportGroupLink('');
        setReportsEnabled(true);
        setReportHistory([]);
        setWarehouseGeo({});
        setRecoveryBalances({P:0,M:0,L:0});
        setRecoveryLedger([]);
        setRememberLogin(true);
        setLocationTracking(false);
        setLocationBusy(false);
      }}
    ]);
  };

  const buildBackupPayload = () => ({
    app:'Grafik Pracy',
    version:5,
    exportedAt:new Date().toISOString(),
    hours,rotation,warehouse,weeks,weekConfigs,autoGenerateWeeks,allow24h,pin,pinEnabled,dark,
    times,personColors,customPeople,conditions,proposals,myPerson,
    vehicleRegistration,reportGroupLink,reportsEnabled,reportHistory,warehouseGeo,
    recoveryBalances,recoveryLedger
  });

  const createBackup = () => {
    setBackupText(JSON.stringify(buildBackupPayload(),null,2));
    setBackupModal(true);
  };

  const shareBackup = async () => {
    try {
      await Share.share({message:JSON.stringify(buildBackupPayload())});
    } catch(e) {
      Alert.alert('Błąd','Nie udało się udostępnić kopii.');
    }
  };

  const restoreBackup = () => {
    if(readOnly)return;
    if(CENTRAL_API_ENABLED){setMainBlock('Import grafiku wymaga zatwierdzenia na serwerze. Nie przywrócono lokalnej kopii.');return;}
    try {
      const data = JSON.parse(backupText);
      const validHours = value => [8,10,12].includes(value);
      const validRotation = value => value === 'P' || value === 'M';
      const validWeekConfigs = value => isValidWeekIdMap(value) && Object.entries(value).every(([key,config]) => (
        config && typeof config === 'object' && !Array.isArray(config)
        && (config.hours === undefined || validHours(config.hours))
        && (config.rotation === undefined || validRotation(config.rotation))
        && (config.warehouse === undefined || typeof config.warehouse === 'string')
        && (config.times === undefined || (
          config.times && typeof config.times === 'object' && !Array.isArray(config.times)
          && ['s1','e1','s2','e2'].every(field => typeof config.times[field] === 'string' && /^\d{2}:\d{2}$/.test(config.times[field]))
        ))
      ));
      const validCustomPeople = value => value === undefined || (value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([key,person]) => /^(?:P|M|L|E_[a-z0-9]+)$/.test(key) && person && typeof person.name === 'string' && person.name.trim().length>=2 && person.name.trim().length<=60));
      const backupPersonKeys = Object.keys({...DEFAULT_PEOPLE,...(data.customPeople||{})});
      const validBalances = value => value && typeof value === 'object'
        && backupPersonKeys.every(key => Number.isFinite(Number(value[key] ?? 0)) && Number(value[key] ?? 0) >= 0);
      const validLedger = value => Array.isArray(value) && value.length <= 500
        && value.every(entry => entry && typeof entry === 'object'
          && backupPersonKeys.includes(entry.person)
          && Number.isFinite(Number(entry.delta))
          && Number(entry.delta) !== 0
          && typeof entry.reason === 'string'
          && String(entry.id || '').length > 0);
      if (!data || data.app !== 'Grafik Pracy' || Number(data.version) !== 5) throw new Error('bad-version');
      if (!validHours(data.hours) || !validRotation(data.rotation) || !isValidScheduleWeekMap(data.weeks) || !validWeekConfigs(data.weekConfigs || {}) || !validCustomPeople(data.customPeople) || !isValidScheduleConditions(data.conditions || []) || !validBalances(data.recoveryBalances || {}) || !validLedger(data.recoveryLedger || [])) {
        throw new Error('bad-schema');
      }
      const validation=validateBackupWeekTimes(data,DEFAULT_TIMES);
      if(!validation.ok){notifyScheduleTime('Kopia nie została przywrócona','Tydzień/konfiguracja '+validation.weekId+': '+weekTimeValidationMessage(validation,data.weekConfigs?.[validation.weekId]?.hours||data.hours));return;}
      setHours(data.hours);
      setRotation(data.rotation || 'P');
      setWarehouse(data.warehouse || 'PNT B');
      setWeeks(data.weeks || {});
      setWeekConfigs(data.weekConfigs || {});
      setAutoGenerateWeeks(!!data.autoGenerateWeeks);
      setAllow24h(data.allow24h === true);
      setPin(data.pin || '');
      setPinEnabled(!!data.pinEnabled);
      setDark(data.dark !== false);
      setCustomPeople(data.customPeople && typeof data.customPeople==='object' ? data.customPeople : {});
      setPersonColors({...{P:DEFAULT_PEOPLE.P.color,M:DEFAULT_PEOPLE.M.color,L:DEFAULT_PEOPLE.L.color},...(data.personColors || {})});
      const restoredConditions = Array.isArray(data.conditions) ? data.conditions : [];
      const hasSundayL1 = restoredConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===1);
      const hasSundayL2 = restoredConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===2);
      setConditions([
        ...(hasSundayL1 ? [] : [DEFAULT_BUSINESS_CONDITIONS[0]]),
        ...(hasSundayL2 ? [] : [DEFAULT_BUSINESS_CONDITIONS[1]]),
        ...restoredConditions
      ]);
      setProposals(Array.isArray(data.proposals) ? data.proposals : []);
      setMyPerson(PERSON_KEYS.includes(data.myPerson) && !data.customPeople?.[data.myPerson]?.archived ? data.myPerson : 'P');
      setVehicleRegistration(data.vehicleRegistration || '');
      setReportGroupLink(data.reportGroupLink || '');
      setReportsEnabled(data.reportsEnabled !== false);
      setReportHistory(Array.isArray(data.reportHistory) ? data.reportHistory : []);
      setWarehouseGeo(data.warehouseGeo || {});
      setRecoveryBalances(normalizeRecoveryBalances(data.recoveryBalances,backupPersonKeys));
      setRecoveryLedger(normalizeRecoveryLedger(data.recoveryLedger,backupPersonKeys));
      setTimes(backupDefaultTimes(data,DEFAULT_TIMES));
      setBackupModal(false);
      Alert.alert('Gotowe','Kopia została przywrócona.');
    } catch(e) {
      Alert.alert('Nieprawidłowa kopia','Wklej pełny plik JSON wyeksportowany z aplikacji.');
    }
  };

  const shareFile = async (uri, mimeType, title, authorize=()=>true,authorizeFresh=null) => {
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert('Udostępnianie niedostępne','Na tym urządzeniu nie można otworzyć menu udostępniania.');
        return false;
      }
      if(!authorize()||authorizeFresh&&(!await authorizeFresh()||!authorize()))return false;
      await Sharing.shareAsync(uri, {mimeType, dialogTitle:title});
      return true;
    } catch(e) {
      Alert.alert('Błąd','Nie udało się udostępnić pliku.');
      return false;
    }
  };
  const printSchedulePdf=async html=>(await Print.printToFileAsync({html,width:595,height:842})).uri;

  const requestExportDirectory = async (authorize,pickerLifecycle=null,authorizeFresh=null) => {
    if(pickerLifecycle&&!pickerLifecycle.beforePicker())return null;
    let permission,returned=true;
    try{permission=await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();}
    finally{if(pickerLifecycle)returned=await pickerLifecycle.afterPicker();}
    if (!returned||!authorize() || !permission?.granted || !permission.directoryUri) return null;
    if(authorizeFresh&&(!await authorizeFresh()||!authorize()))return null;
    await AsyncStorage.setItem(EXPORT_DIRECTORY_KEY,permission.directoryUri);
    return permission.directoryUri;
  };

  const saveFileToDevice = async (uri,mimeType,fileName,{silent=false,authorize=()=>true,authorizeFresh=null,pickerLifecycle=null}={}) => {
    if(!authorize())return false;
    if (Platform.OS !== 'android') {
      await shareFile(uri,mimeType,'Zapisz plik na urządzeniu',authorize);
      return false;
    }
    try {
      let directoryUri = await AsyncStorage.getItem(EXPORT_DIRECTORY_KEY);
      const base64 = await FileSystem.readAsStringAsync(uri,{encoding:FileSystem.EncodingType.Base64});
      // Check a cached SAF folder before any create/write. Only a failed
      // read-only probe may reopen the picker for a range export; never retry
      // a create/write whose outcome could be uncertain.
      if(authorizeFresh&&directoryUri){
        try{await FileSystem.StorageAccessFramework.readDirectoryAsync(directoryUri);}
        catch{
          if(!authorize())return false;
          await AsyncStorage.removeItem(EXPORT_DIRECTORY_KEY).catch(()=>{});
          directoryUri=null;
        }
      }
      for (let attempt=0; attempt<2; attempt++) {
        if(!authorize())return false;
        if (!directoryUri) directoryUri = await requestExportDirectory(authorize,pickerLifecycle,authorizeFresh);
        if(!authorize())return false;
        if (!directoryUri) {
          if (!silent) Alert.alert('Zapis anulowany','Nie wybrano folderu docelowego. Wybierz folder, np. Pobrane, aby zapisać plik.');
          return false;
        }
        try {
          const extension = mimeType === 'application/pdf' ? '.pdf' : '.jpg';
          const safeName = String(fileName || 'Grafik').replace(/\\.(?:jpg|jpeg|pdf)$/i,'').replace(/[\\/:*?"<>|]/g,'_');
          const displayName = safeName + extension;
          // Multi-week JPGs require an exact full-range reread immediately before each
          // file creation/write. Weekly callers retain their existing synchronous guard.
          if(authorizeFresh&&(!await authorizeFresh()||!authorize()))return false;
          const targetUri = await FileSystem.StorageAccessFramework.createFileAsync(directoryUri,safeName,mimeType);
          if(!authorize())return false;
          if(authorizeFresh&&(!await authorizeFresh()||!authorize()))return false;
          await FileSystem.writeAsStringAsync(targetUri,base64,{encoding:FileSystem.EncodingType.Base64});
          if (!silent) Alert.alert('Zapisano na urządzeniu',`Plik ${displayName} został zapisany w wybranym folderze.`);
          return true;
        } catch (writeError) {
          if(!authorize()||authorizeFresh)return false;
          await AsyncStorage.removeItem(EXPORT_DIRECTORY_KEY).catch(()=>{});
          directoryUri = null;
          if (attempt === 1) throw writeError;
        }
      }
      return false;
    } catch(error) {
      console.error('Nie udało się zapisać pliku na urządzeniu:',error);
      if (!silent) Alert.alert('Błąd zapisu','Nie udało się zapisać pliku. Spróbuj ponownie i wybierz folder Pobrane.');
      return false;
    }
  };

  const forgetRangeExportFolder = async authorize => {if(authorize())await AsyncStorage.removeItem(EXPORT_DIRECTORY_KEY).catch(()=>{});};

  const centralAdminExport = CENTRAL_API_ENABLED && !!cloudUser && cloudRole==='admin' && !guestMode;
  const exportWarningMessage = 'Nie można udostępnić ani zapisać grafiku bez potwierdzenia serwera. Odśwież grafik lub popraw niezatwierdzone zmiany.';
  // Only shared values used by this week's output can invalidate its confirmation.
  const exportSettingsMatch = () => {
    const baseline=exportSettingsRef.current;
    if(!baseline||baseline.uid!==cloudUser?.uid)return false;
    const config=weekConfigs[wkKey];
    if((config?.hours||baseline.hours)!==currentWeekHours||
       (config?.warehouse||baseline.warehouse)!==currentWeekWarehouse)return false;
    if(!config?.times&&!DEFAULT_TIMES[currentWeekHours])return false;
    if(baseline.customPeople!==undefined&&(!baseline.customPeople||typeof baseline.customPeople!=='object'||Array.isArray(baseline.customPeople)))return false;
    const confirmedPeople={...DEFAULT_PEOPLE,...baseline.customPeople};
    const matches=key=>typeof confirmedPeople[key]?.name==='string'&&!!confirmedPeople[key].name.trim()&&confirmedPeople[key].name===PEOPLE[key]?.name;
    return (sharePerson==='all'||matches(sharePerson))&&
      currentWeek.every(day=>day.shifts.every(slot=>!slot.person||matches(slot.person)));
  };
  const checkScheduleExport = () => canExportConfirmedSchedule({
    centralAdmin:centralAdminExport,ownerUid:cloudUser?.uid,baselineOwnerUid:scheduleExportOwnerRef.current,
    localSlots:weekToShiftMap(currentWeek,wkKey),remoteSlots:remoteShiftMapByWeekRef.current[wkKey],
    localConfig:weekConfigs[wkKey]||null,remoteConfig:remoteWeekConfigByWeekRef.current[wkKey]||null,
    pending:!ready||!cloudSettingsReady||mainWriteBusy||mainWriteLockRef.current||!!scheduleConfirmation||offSaveLockRef.current||
      (centralAdminExport&&!exportSettingsMatch())||
      !!localDirtyShiftKeysRef.current[wkKey]?.length||!!localDirtyWeekConfigRef.current[wkKey]
  });
  const exportSession=exportSessionRef.current;
  const authenticatedExport=!!cloudUser?.uid&&!guestMode;
  scheduleExportGuardRef.current={centralAdminExport,guestMode,role:cloudRole,ownerUid:cloudUser?.uid||null,weekKey:wkKey,check:checkScheduleExport};
  const requireConfirmedScheduleExport = () => {
    const latest=scheduleExportGuardRef.current;
    // A login can restore the same UID, week and layer snapshot. Only the
    // session instance distinguishes a pending export from the previous login.
    const sameSession=!authenticatedExport||
      (exportSession&&exportSession===exportSessionRef.current&&latest?.ownerUid===cloudUser.uid&&
       latest.role===cloudRole&&latest.weekKey===wkKey);
    if (sameSession&&latest?.guestMode===guestMode&&(!centralAdminExport||latest.centralAdminExport)&&latest.check()) {
      setScheduleExportWarning('');return true;
    }
    setScheduleExportWarning(exportWarningMessage);
    if(Platform.OS!=='web')Alert.alert('Grafik niepotwierdzony',exportWarningMessage);
    return false;
  };
  const layerScope={uid:cloudUser?.uid||null,admin:canViewKamag,personKey:cloudUser?.personKey||null,week:wkKey};
  const layerSnapshot=useMemo(()=>layerSnapshotText?JSON.parse(layerSnapshotText):null,[layerSnapshotText]);
  const layerReady=!canViewMine||layerExportReady(layerSnapshot,layerScope,currentWeek,currentWeekTimes);
  const exportLayers=canViewMine&&layerReady?layerSnapshot:null;
  // Overlay names may include people with no ordinary shifts this week. Keep
  // the existing confirmed-settings invariant for those names as well.
  const layerNamesConfirmed=()=>{
    if(!centralAdminExport||!exportLayers)return true;
    const confirmed={...DEFAULT_PEOPLE,...exportSettingsRef.current?.customPeople};
    return exportLayers.projected.every(layer=>layer.kind!=='availability'||Object.values(layer.marks).flat().every(row=>
      typeof confirmed[row.person]?.name==='string'&&!!confirmed[row.person].name.trim()&&confirmed[row.person].name===PEOPLE[row.person]?.name));
  };
  const layerStateKey=JSON.stringify([layerScopeKey(layerScope),cloudRole,guestMode,!!canViewMine,
    layerGeometryKey(currentWeek,currentWeekTimes),weekToShiftMap(currentWeek,wkKey),currentWeekHours,currentWeekWarehouse,
    PERSON_KEYS.map(key=>[key,PEOPLE[key]?.name]),sharePerson,shareFormat,viewMode]);
  const layerExportState={key:layerStateKey,snapshot:canViewMine?layerSnapshotText:null,
    needsLayers:canViewMine,ready:layerReady&&layerNamesConfirmed()&&(sharePerson==='all'||!exportLayers?.projected.some(layer=>layer.kind==='kamag'&&layer.selectedKamag===null))};
  layerExportStateRef.current=layerExportState;
  const requireConfirmedLayerExport=guard=>{
    const latest=layerExportStateRef.current;
    if(!requireConfirmedScheduleExport())return false;
    if(guard?.ready&&latest?.ready&&guard.key===latest.key&&guard.snapshot===latest.snapshot&&
       (!latest.needsLayers||latest.snapshot===layerSnapshotRef.current))return true;
    const message='Nie można zapisać grafiku, dopóki widoczne oznaczenia KAMAG i niedostępności nie zostaną potwierdzone. Poczekaj na odświeżenie.';
    setScheduleExportWarning(message);
    if(Platform.OS!=='web')Alert.alert('Oznaczenia niepotwierdzone',message);
    return false;
  };
  const layerLines=(day,slot)=>layerBadges(exportLayers,day,slot,PEOPLE,sharePerson).map(layerBadgeText);
  const openReadyScheduleExport = () => {if(requireConfirmedLayerExport(layerExportState))setExportModal(true);};

  const ownerOverlayCaptureRef=layerExportStateRef;
  const ownerOverlayCaptureCurrent=generation=>!ownerOverlayCaptureRef.ownerOverlayCapture?.owner&&
    (ownerOverlayCaptureRef.ownerOverlayCapture?.generation??0)===generation;
  const saveScheduleJpg = async () => {
    const guard=layerExportState;
    if(!requireConfirmedLayerExport(guard))return;
    const ownerCaptureGeneration=ownerOverlayCaptureRef.ownerOverlayCapture?.generation??0;
    const captureAllowed=()=>ownerOverlayCaptureCurrent(ownerCaptureGeneration)&&requireConfirmedLayerExport(guard);
    if(!ownerOverlayCaptureCurrent(ownerCaptureGeneration)){Alert.alert('Podgląd tylko do odczytu','Wyłącz podgląd grafiku właściciela i KAMAG, aby zapisać JPG.');return;}
    try { if(!scheduleGraphicRef.current)throw new Error('Brak widoku grafiku.'); const uri=await captureRef(scheduleGraphicRef,{format:'jpg',quality:0.95,result:'tmpfile',width:Math.min(Dimensions.get('window').width*3,1440)}); if(!ownerOverlayCaptureCurrent(ownerCaptureGeneration)||!requireConfirmedLayerExport(guard))return; await saveFileToDevice(uri,'image/jpeg',`Grafik_${iso(weekStart)}_${Date.now()}.jpg`,{authorize:captureAllowed}); }
    catch(error){console.log(error);Alert.alert('Błąd','Nie udało się zapisać grafiku JPG.');}
  };
  const saveWeeklySummaryJpg = async () => {
    if(!requireConfirmedScheduleExport())return;
    try { if(!getWeeklySummaryLines().length){Alert.alert('Podsumowanie tygodnia','W tym tygodniu nie ma obsadzonych zmian.');return;} if(!summaryExportRef.current)throw new Error('Brak podsumowania.'); const uri=await captureRef(summaryExportRef,{format:'jpg',quality:0.95,result:'tmpfile',width:Math.min(Dimensions.get('window').width*3,1440)}); if(!requireConfirmedScheduleExport())return; const datePart=d=>`${String(d.getDate()).padStart(2,'0')}-${String(d.getMonth()+1).padStart(2,'0')}-${d.getFullYear()}`; await saveFileToDevice(uri,'image/jpeg',`Podsumowanie_tygodnia_${datePart(weekStart)}.jpg`,{authorize:requireConfirmedScheduleExport}); }
    catch(error){console.log(error);Alert.alert('Błąd','Nie udało się zapisać podsumowania tygodnia JPG.');}
  };

  const exportJpg = async (saveToDevice=false) => {
    const guard=layerExportState;
    if(!requireConfirmedLayerExport(guard))return;
    try {
      if (!exportRef.current) return;
      const uri = await captureRef(exportRef, {format:'jpg',quality:0.95,result:'tmpfile',width:Math.min(Dimensions.get('window').width * 3, 1440)});
      if(!requireConfirmedLayerExport(guard))return;
      const fileName = `Grafik_${iso(weekStart)}_${sharePerson==='all'?'wszyscy':sharePerson}_${Date.now()}.jpg`;
      if (saveToDevice) await saveFileToDevice(uri,'image/jpeg',fileName,{authorize:()=>requireConfirmedLayerExport(guard)});
      else await shareFile(uri, 'image/jpeg', 'Udostępnij grafik JPG',()=>requireConfirmedLayerExport(guard));
    } catch(e) { console.log(e); Alert.alert('Błąd','Nie udało się przygotować grafiku JPG.'); }
  };

  const escapeHtml = value => String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');

  const exportPdf = async (saveToDevice=false) => {
    const guard=layerExportState;
    if(!requireConfirmedLayerExport(guard))return;
    try {
      const selectedKeys=sharePerson==='all'?PERSON_KEYS:[sharePerson];
      const personLabel=sharePerson==='all'?'CAŁY GRAFIK':selectedKeys.map(k=>PEOPLE[k].name).join(', ');
      const layerHtml=(day,slot)=>layerLines(day,slot).map(escapeHtml).join('<br>');
      const rowLayer=(day,slot)=>{const contents=layerHtml(day,slot);return contents?`<tr><td colspan="3" style="height:auto;text-align:left;background:#e8eef5">${contents}</td></tr>`:'';};
      const rows=currentWeek.map((d,i)=>{
        const date=addDays(weekStart,i);
        const cells=d.shifts.map((s,si)=>{
          const visible=s.person && (sharePerson==='all'||s.person===sharePerson);
          const name=visible?PEOPLE[s.person].name:sharePerson!=='all'&&layerBadges(exportLayers,i,si,PEOPLE,sharePerson).some(b=>b.kind==='kamag')?'':'WOLNA';
          const wh=visible?(s.warehouse||d.warehouse||currentWeekWarehouse):'';
          return `<td><b>${escapeHtml(name)}</b><br><span>${escapeHtml(wh)}</span><br><span>${visible?escapeHtml(shiftTime(currentWeekTimes,si+1,d.shifts[si])):''}</span>${layerHtml(i,si)?'<br>'+layerHtml(i,si):''}</td>`;
        }).join('');
        return `${rowLayer(i,'carry')}<tr><td><b>${DAYS[i]}</b><br><span>${shortDate(date)}</span></td>${cells}</tr>${rowLayer(i,'gap')}`;
      }).join('');
      let body;
      if(shareFormat==='list'){
        body=currentWeek.map((d,i)=>{
          const date=addDays(weekStart,i);
          const items=d.shifts.filter(s=>s.person && (sharePerson==='all'||s.person===sharePerson)).map(s=>`${PEOPLE[s.person].name} · ${shiftTime(currentWeekTimes,s.shift,s)} · ${s.warehouse||d.warehouse||warehouse}`);
          return `<div style="border-bottom:1px solid #ccc;padding:7px 0">${layerHtml(i,'carry')?layerHtml(i,'carry')+'<br>':''}<b>${DAYS[i]} ${shortDate(date)}</b><br>${items.length?items.map(escapeHtml).join('<br>'):sharePerson!=='all'&&[0,1,'gap'].some(slot=>layerBadges(exportLayers,i,slot,PEOPLE,sharePerson).some(b=>b.kind==='kamag'))?'':'WOLNE'}${[0,1,'gap'].map(slot=>layerHtml(i,slot)).filter(Boolean).map(html=>'<br>'+html).join('')}</div>`;
        }).join('');
        body=`<div style="font-size:12px">${body}</div>`;
      } else {
        body=`<table><thead><tr><th>Dzień</th><th>I · ${escapeHtml(currentWeekTimes.s1)}–${escapeHtml(currentWeekTimes.e1)}</th><th>II · ${escapeHtml(currentWeekTimes.s2)}–${escapeHtml(currentWeekTimes.e2)}</th></tr></thead><tbody>${rows}</tbody></table>`;
      }
      const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@page{size:A4 landscape;margin:18px}body{font-family:Arial,sans-serif;color:#111;margin:0}h1{font-size:22px;margin:0 0 4px}p{margin:0 0 14px;color:#555;font-size:12px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #555;padding:8px;text-align:center;font-size:11px;vertical-align:middle}th{background:#222;color:#fff}td:first-child{width:14%;text-align:left}td{height:55px}span{color:#666}</style></head><body><h1>GRAFIK PRACY</h1><p>${fullDate(weekStart)} – ${fullDate(addDays(weekStart,6))} · ${currentWeekHours} h · ${escapeHtml(personLabel)}</p>${body}</body></html>`;
      const {uri}=await Print.printToFileAsync({html,width:842,height:595});
      if(!requireConfirmedLayerExport(guard))return;
      const fileName = `Grafik_${iso(weekStart)}_${sharePerson==='all'?'wszyscy':sharePerson}_${Date.now()}.pdf`;
      if (saveToDevice) await saveFileToDevice(uri,'application/pdf',fileName,{authorize:()=>requireConfirmedLayerExport(guard)});
      else await shareFile(uri,'application/pdf','Udostępnij grafik PDF',()=>requireConfirmedLayerExport(guard));
    } catch(e){console.log(e);Alert.alert('Błąd','Nie udało się przygotować grafiku PDF.');}
  };

  const listExport = (forExport=false, personFilter='all') => {
    const theme=viewTemplates.list;
    return (
      <View ref={forExport ? exportRef : undefined} collapsable={false} style={[
        S.tableCard,forExport&&S.exportCard,
        theme==='colorful'&&{backgroundColor:'#fff7ed',borderColor:'#f97316',borderWidth:2,borderRadius:10,padding:12},
        theme==='compact'&&{backgroundColor:'#111827',borderColor:'#475569',borderRadius:8,paddingHorizontal:7}
      ]}>
        <Text style={[S.tableTitle,theme==='colorful'&&{color:'#9a3412',fontSize:22,letterSpacing:1.1},theme==='compact'&&{fontSize:14}]}>GRAFIK — {personFilter==='all'?'WSZYSCY':PEOPLE[personFilter]?.name}</Text>
        <Text style={[S.tableSubtitle,theme==='colorful'&&{color:'#c2410c'},theme==='compact'&&{fontSize:9},theme==='swiss'&&{color:'#d1d5db',fontSize:11,fontWeight:'700'},theme==='matrix'&&{color:'#4ade80',fontSize:10},theme==='planner'&&{color:'#92400e',fontSize:11}]}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))} · {currentWeekHours} h</Text>
        {currentWeek.map((d,i)=>{
          const date=addDays(weekStart,i);
          const items=d.shifts.filter(s=>s.person && (personFilter==='all'||s.person===personFilter));
          const hasKamag=personFilter!=='all'&&[0,1,'gap'].some(slot=>layerBadges(exportLayers,i,slot,PEOPLE,personFilter).some(b=>b.kind==='kamag'));
          return <View key={d.dayIndex} style={[
            S.listExportRow,
            theme==='colorful'&&{backgroundColor:'#ffedd5',paddingHorizontal:12,paddingVertical:11,borderLeftWidth:5,borderLeftColor:'#ea580c',borderBottomWidth:0,borderRadius:8,marginTop:6},
            theme==='compact'&&{paddingVertical:4,paddingHorizontal:5,borderBottomColor:'#475569'}
          ]}>
            {renderExportMarks(i,'carry',personFilter)}
            <Text style={[S.listExportDay,theme==='colorful'&&{color:'#7c2d12',fontSize:15},theme==='compact'&&{fontSize:11}]}>{DAYS[i]} · {shortDate(date)}</Text>
            {items.length?items.map(s=><Text key={s.id} style={[S.listExportItem,theme==='colorful'&&{color:personColor(s.person),fontSize:13,fontWeight:'900'},theme==='compact'&&{fontSize:10,marginTop:1}]}>{PEOPLE[s.person].name} · {shiftTime(currentWeekTimes,s.shift,s)} · {s.warehouse||d.warehouse||currentWeekWarehouse}</Text>):hasKamag?null:<Text style={S.listExportItem}>WOLNE</Text>}
            {[0,1,'gap'].map(slot=><React.Fragment key={slot}>{renderExportMarks(i,slot,personFilter)}</React.Fragment>)}
          </View>;
        })}
      </View>
    );
  };

  const renderExportMarks=(day,slot,personFilter,fullKamag=false)=><SlotMarks day={day} slot={slot} snapshot={exportLayers} people={PEOPLE} personFilter={personFilter} fullKamag={fullKamag}/>;

  const compactTable = (forExport=false, personFilter='all') => {
    const theme=viewTemplates.table;
    return (
      <View ref={forExport ? exportRef : undefined} collapsable={false} style={[
        S.tableCard,forExport&&S.exportCard,
        theme==='dark'&&{backgroundColor:'#071521',borderColor:'#0e7490',borderWidth:2,borderRadius:7},
        theme==='colorful'&&{backgroundColor:'#fff7ed',borderColor:'#fb923c',borderWidth:2,borderRadius:5},
        theme==='compact'&&{backgroundColor:'#111827',borderColor:'#475569',borderRadius:7},
        theme==='swiss'&&{backgroundColor:'#f8fafc',borderColor:'#111827',borderWidth:3,borderRadius:0},
        theme==='matrix'&&{backgroundColor:'#020617',borderColor:'#22c55e',borderWidth:2,borderRadius:2},
        theme==='planner'&&{backgroundColor:'#fefce8',borderColor:'#ca8a04',borderWidth:1,borderRadius:3},theme==='neon'&&{backgroundColor:'#071521',borderColor:'#22d3ee',borderWidth:2,borderRadius:8,shadowColor:'#06b6d4',shadowOpacity:0.35,shadowRadius:12},theme==='pastel'&&{backgroundColor:'#f6f0ff',borderColor:'#c4b5fd',borderWidth:1,borderRadius:18},theme==='outline'&&{backgroundColor:'#fff',borderColor:'#111827',borderWidth:3,borderRadius:2},theme==='industrial'&&{backgroundColor:'#202833',borderColor:'#718096',borderWidth:2,borderRadius:4},theme==='pop'&&{backgroundColor:'#fff21a',borderColor:'#111',borderWidth:3,borderRadius:3},theme==='mint'&&{backgroundColor:'#d9fff3',borderColor:'#0f766e',borderWidth:2,borderRadius:16}
      ]}>
        <View style={[S.tableTitleRow,
          theme==='dark'&&{backgroundColor:'#0b2635',borderBottomColor:'#155e75',padding:16},
          theme==='colorful'&&{backgroundColor:'#ffedd5',borderBottomColor:'#fdba74',padding:16},
          theme==='compact'&&{padding:7},
          theme==='swiss'&&{backgroundColor:'#111827',padding:18,borderBottomWidth:5,borderBottomColor:'#ef4444'},
          theme==='matrix'&&{backgroundColor:'#052e16',padding:14,borderBottomColor:'#22c55e'},
          theme==='planner'&&{backgroundColor:'#fef3c7',padding:12,borderBottomColor:'#ca8a04'},theme==='neon'&&{backgroundColor:'#082f49',borderBottomColor:'#0891b2',padding:16},theme==='pastel'&&{backgroundColor:'#ede9fe',borderBottomColor:'#c4b5fd',padding:17},theme==='outline'&&{backgroundColor:'#111827',padding:18,borderBottomWidth:5,borderBottomColor:'#ef4444'},theme==='industrial'&&{backgroundColor:'#111827',padding:14,borderBottomColor:'#64748b'},theme==='pop'&&{backgroundColor:'#facc15',padding:16,borderBottomColor:'#111',borderBottomWidth:3},theme==='mint'&&{backgroundColor:'#99f6e4',padding:16,borderBottomColor:'#0f766e'}]}>
          <View style={{flex:1}}>
            <Text style={[S.tableTitle,theme==='dark'&&{color:'#99f6e4',fontSize:21,letterSpacing:1.4},theme==='colorful'&&{color:'#7c2d12',fontSize:22,letterSpacing:1.6},theme==='compact'&&{fontSize:14,letterSpacing:0},theme==='swiss'&&{color:'#fff',fontSize:25,letterSpacing:2},theme==='matrix'&&{color:'#86efac',fontSize:20,letterSpacing:3},theme==='planner'&&{color:'#713f12',fontSize:19,letterSpacing:0.5},theme==='neon'&&{color:'#a5f3fc',fontSize:23,letterSpacing:2},theme==='pastel'&&{color:'#5b21b6',fontSize:21,letterSpacing:0.6},theme==='outline'&&{color:'#fff',fontSize:25,letterSpacing:2},theme==='industrial'&&{color:'#e2e8f0',fontSize:20,letterSpacing:2},theme==='pop'&&{color:'#111',fontSize:27,letterSpacing:1},theme==='mint'&&{color:'#115e59',fontSize:23,letterSpacing:1}]}>GRAFIK PRACY</Text>
            <Text style={[S.tableSubtitle,theme==='dark'&&{color:'#a5c5d3'},theme==='colorful'&&{color:'#9a3412'},theme==='compact'&&{fontSize:9}]}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))} · {currentWeekHours} h</Text>
          </View>
          {!forExport && <Text style={S.tableWarehouse}>{currentWeekWarehouse}</Text>}
        </View>
        <View style={[S.tableHeader,theme==='colorful'&&{backgroundColor:'#7c3aed',paddingVertical:5},theme==='dark'&&{backgroundColor:'#0e7490',paddingVertical:6},theme==='compact'&&{backgroundColor:'#334155'},theme==='swiss'&&{backgroundColor:'#ef4444',paddingVertical:12},theme==='matrix'&&{backgroundColor:'#14532d'},theme==='planner'&&{backgroundColor:'#eab308'},theme==='neon'&&{backgroundColor:'#0e7490'},theme==='pastel'&&{backgroundColor:'#c4b5fd'},theme==='outline'&&{backgroundColor:'#111827'},theme==='industrial'&&{backgroundColor:'#475569'},theme==='pop'&&{backgroundColor:'#111'},theme==='mint'&&{backgroundColor:'#0f766e'}]}>
          <Text style={[S.tableCell,S.tableDayCell,S.tableHead,theme==='colorful'&&{fontSize:13},theme==='compact'&&{fontSize:10,padding:4},theme==='swiss'&&{fontSize:12,letterSpacing:1},theme==='matrix'&&{color:'#dcfce7',fontSize:10},theme==='planner'&&{color:'#422006',fontSize:11}]}>Dzień</Text>
          <Text style={[S.tableCell,S.tableShiftCell,S.tableHead,theme==='colorful'&&{fontSize:13},theme==='compact'&&{fontSize:10,padding:4}]}>I ZMIANA</Text>
          <Text style={[S.tableCell,S.tableShiftCell,S.tableHead,theme==='colorful'&&{fontSize:13},theme==='compact'&&{fontSize:10,padding:4}]}>II ZMIANA</Text>
        </View>
        {currentWeek.map((d,i) => {
          const date = addDays(weekStart,i);
          return <React.Fragment key={d.dayIndex}>{forExport?renderExportMarks(i,'carry',personFilter):<SlotMarks day={i} slot="carry"/>}<View style={[S.tableRow,theme==='dark'&&{backgroundColor:i%2?'#0b1c29':'#102636',borderTopColor:'#164e63'},theme==='colorful'&&{backgroundColor:i%2?'#fff7ed':'#ffedd5',borderTopColor:'#fed7aa'},theme==='compact'&&{borderTopColor:'#475569'},theme==='swiss'&&{backgroundColor:i%2?'#f1f5f9':'#fff',borderTopColor:'#111827',borderTopWidth:2},theme==='matrix'&&{backgroundColor:i%2?'#052e16':'#022c22',borderTopColor:'#166534'},theme==='planner'&&{backgroundColor:i%2?'#fef9c3':'#fff',borderTopColor:'#eab308'},theme==='neon'&&{backgroundColor:i%2?'#0c2434':'#102f43',borderTopColor:'#155e75'},theme==='pastel'&&{backgroundColor:i%2?'#faf5ff':'#f3e8ff',borderTopColor:'#ddd6fe'},theme==='outline'&&{backgroundColor:i%2?'#f3f4f6':'#fff',borderTopColor:'#111827',borderTopWidth:2},theme==='industrial'&&{backgroundColor:i%2?'#283442':'#334155',borderTopColor:'#64748b'},theme==='pop'&&{backgroundColor:i%2?'#fff9a6':'#fff',borderTopColor:'#111',borderTopWidth:2},theme==='mint'&&{backgroundColor:i%2?'#ecfdf5':'#ccfbf1',borderTopColor:'#5eead4'}]}>
            <Text style={[S.tableCell,S.tableDayCell,S.tableDay,theme==='dark'&&{color:'#ccfbf1',fontSize:10},theme==='colorful'&&{color:'#9a3412',fontSize:12,fontWeight:'900'},theme==='compact'&&{fontSize:9,padding:4},theme==='swiss'&&{fontSize:12,fontWeight:'900',color:'#111827'},theme==='matrix'&&{fontSize:10,color:'#86efac'},theme==='planner'&&{fontSize:11,color:'#713f12',fontWeight:'900'}]}>{DAYS[i]} {shortDate(date)}</Text>
            {[0,1].map(si => {
              const original=d.shifts[si]; const sh=forExport&&personFilter!=='all'&&original.person!==personFilter?{...original,person:null}:original; const p=sh.person ? PEOPLE[sh.person] : null;
              const selectedKamag=forExport&&personFilter!=='all'&&layerBadges(exportLayers,i,si,PEOPLE,personFilter).some(badge=>badge.kind==='kamag');
              return <TouchableOpacity key={si} disabled={forExport} onPress={()=>!readOnly && openShiftEditor(i,si)} style={[
                S.tableCell,S.tableShiftCell,S.tableShift,
                sh.person===personFilter||personFilter==='all'?{backgroundColor:personColor(sh.person)}:{},
                theme==='dark'&&{borderLeftColor:'#164e63',minHeight:76},
                theme==='colorful'&&{borderLeftColor:'#fff',borderLeftWidth:3,minHeight:78},
                theme==='compact'&&{minHeight:49,padding:4,borderLeftColor:'#475569'},
                theme==='swiss'&&{minHeight:88,borderLeftColor:'#111827',borderLeftWidth:5,borderRadius:0,margin:2},
                theme==='matrix'&&{minHeight:82,borderLeftColor:'#22c55e',borderLeftWidth:3,borderRadius:2,margin:2},
                theme==='planner'&&{minHeight:72,borderLeftColor:'#ca8a04',borderLeftWidth:2,borderRadius:3,margin:2},theme==='neon'&&{backgroundColor:sh.person?personColor(sh.person):'#172b3b',borderColor:'#22d3ee',borderLeftColor:'#67e8f9',borderLeftWidth:3,minHeight:82,borderRadius:8,shadowColor:'#22d3ee',shadowOpacity:0.25,shadowRadius:7},theme==='pastel'&&{backgroundColor:sh.person?personColor(sh.person):'#ede9fe',borderColor:'#ddd6fe',borderLeftColor:'#a78bfa',borderLeftWidth:4,minHeight:78,borderRadius:13},theme==='outline'&&{backgroundColor:sh.person?personColor(sh.person):'#fff',borderColor:'#111827',borderWidth:2,borderLeftWidth:5,borderLeftColor:'#111827',borderRadius:3,minHeight:76},theme==='industrial'&&{backgroundColor:sh.person?personColor(sh.person):'#475569',borderColor:'#94a3b8',borderWidth:2,borderRadius:4,minHeight:76},theme==='pop'&&{backgroundColor:sh.person?personColor(sh.person):'#e5e7eb',borderColor:'#111',borderWidth:3,borderRadius:2,minHeight:82},theme==='mint'&&{backgroundColor:sh.person?personColor(sh.person):'#99f6e4',borderColor:'#5eead4',borderLeftColor:'#0f766e',borderLeftWidth:4,borderRadius:12,minHeight:78},
                selectedKamag&&!p&&{padding:0,alignItems:'stretch'}
              ]}>
                {(!selectedKamag||p)&&<><Text style={[S.tablePerson,p&&{color:contrastText(personColor(sh.person))},theme==='dark'&&{fontSize:13,letterSpacing:0.2},theme==='colorful'&&{fontSize:13,fontWeight:'900'},theme==='compact'&&{fontSize:10},theme==='swiss'&&{fontSize:14,fontWeight:'900',color:p?contrastText(personColor(sh.person)):'#111827'},theme==='matrix'&&{fontSize:12,fontWeight:'900',color:p?contrastText(personColor(sh.person)):'#86efac'},theme==='planner'&&{fontSize:12,fontWeight:'900'}]}>{p ? p.name : 'WOLNA'}</Text>
                <Text style={[S.tableMeta,p&&{color:contrastText(personColor(sh.person)),opacity:0.88},theme==='dark'&&{fontSize:10},theme==='colorful'&&{fontSize:10,fontWeight:'700'},theme==='compact'&&{fontSize:8}]}>{p ? (sh.warehouse || d.warehouse || warehouse) : ''}</Text>
                <Text style={[S.tableMeta,p&&{color:contrastText(personColor(sh.person)),opacity:0.88},theme==='dark'&&{fontSize:10},theme==='colorful'&&{fontSize:10,fontWeight:'700'},theme==='compact'&&{fontSize:8}]}>{p ? shiftTime(currentWeekTimes,si+1,sh) : ''}</Text></>}
                {forExport?renderExportMarks(i,si,personFilter,true):<SlotMarks day={i} slot={si}/>}
              </TouchableOpacity>;
            })}
          </View>{forExport?renderExportMarks(i,'gap',personFilter):<SlotMarks day={i}/>}</React.Fragment>;
        })}
      </View>
    );
  };

  const savePin = () => {
    if (pinEnabled && pinEntry.length !== 4) {
      Alert.alert('PIN','PIN musi mieć dokładnie 4 cyfry.');
      return;
    }
    if (!pinEnabled) {
      setPin('');
      setPinEnabled(false);
      setPinEntry('');
      setPinModal(false);
      return;
    }
    setPin(pinEntry);
    setPinEntry('');
    setPinModal(false);
  };

  const header = (
    <View style={S.header}>
      <View style={{flex:1}}>
        <Text style={S.title}>GRAFIK PRACY</Text>
        <Text style={S.muted}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))}</Text>
      </View>
      <TouchableOpacity style={S.help} onPress={()=>setHelp(true)}>
        <Text style={S.helpText}>?</Text>
      </TouchableOpacity>
    </View>
  );

  const scheduleListView = (
    <View style={{marginTop:8}}>
      {currentWeek.map((d,di)=>{
        const date=addDays(weekStart,di);
        const theme=viewTemplates.list;
        return <View key={d.dayIndex} style={[
          S.day,isTodayDay(di)&&S.dayToday,
          theme==='colorful'&&{backgroundColor:'#fff7ed',borderColor:'#fb923c',borderWidth:2,borderRadius:9,padding:15},
          theme==='compact'&&{backgroundColor:'#111827',borderColor:'#475569',borderRadius:8,padding:8,marginBottom:7},
          theme==='timeline'&&{backgroundColor:'#101827',borderColor:'#334155',borderLeftWidth:5,borderLeftColor:'#38bdf8',borderRadius:4,padding:13,marginBottom:12},
          theme==='magazine'&&{backgroundColor:'#fffdf7',borderColor:'#d6c6a5',borderWidth:1,borderRadius:2,padding:18,marginBottom:14},theme==='neon'&&{backgroundColor:'#082f49',borderColor:'#22d3ee',borderWidth:1,borderRadius:12,padding:15},theme==='pastel'&&{backgroundColor:'#f5f0ff',borderColor:'#c4b5fd',borderRadius:18,padding:16},theme==='outline'&&{backgroundColor:'#fff',borderColor:'#111827',borderWidth:3,borderRadius:2,padding:15},theme==='industrial'&&{backgroundColor:'#273444',borderColor:'#94a3b8',borderWidth:2,borderRadius:4,padding:13},theme==='pop'&&{backgroundColor:'#fff21a',borderColor:'#111',borderWidth:3,borderRadius:3,padding:15},theme==='mint'&&{backgroundColor:'#d9fff3',borderColor:'#0f766e',borderWidth:2,borderRadius:16,padding:15}
        ]}>
          <SlotMarks day={di} slot="carry"/>
          <View style={S.between}>
            <View>
              <View style={S.dayTitleRow}><Text style={[S.dayTitle,theme==='colorful'&&{color:'#9a3412',fontSize:23,letterSpacing:0.5},theme==='compact'&&{fontSize:16},['pastel','outline','pop','mint'].includes(theme)&&{color:theme==='pop'?'#111827':theme==='mint'?'#134e4a':theme==='pastel'?'#56334c':'#111827',fontSize:theme==='industrial'?19:18,letterSpacing:theme==='outline'||theme==='industrial'?1:0}]}>{DAYS[di]}</Text>{isTodayDay(di)&&<Text style={S.todayBadge}>DZISIAJ</Text>}</View>
              <Text style={[S.muted,theme==='colorful'&&{color:'#c2410c'},theme==='compact'&&{fontSize:10},['pastel','outline','pop','mint'].includes(theme)&&{color:theme==='mint'?'#0f766e':theme==='pastel'?'#8b5b79':'#374151'}]}>{shortDate(date)} · {d.warehouse||currentWeekWarehouse}</Text>
            </View>
            <Text style={[S.dayBadge,theme==='colorful'&&{backgroundColor:'#7c3aed',color:'#fff'},theme==='compact'&&{paddingHorizontal:7,paddingVertical:4,fontSize:10}]}>{d.shifts.filter(s=>s.person).length}/2</Text>
          </View>
          {d.shifts.map((s,si)=>{
            const person=s.person?PEOPLE[s.person]:null;
            return <TouchableOpacity key={s.id} disabled={readOnly} onPress={()=>openShiftEditor(di,si)} style={[
              S.shift,{marginTop:8},s.locked&&S.locked,
              theme==='colorful'&&{backgroundColor:'#fff',borderColor:person?personColor(s.person):'#fdba74',borderLeftWidth:6,borderRadius:7,padding:14},
              theme==='compact'&&{backgroundColor:'#1f2937',borderColor:'#475569',borderRadius:7,padding:8,marginTop:5},
              theme==='timeline'&&{backgroundColor:'#1e293b',borderColor:'#475569',borderLeftWidth:3,borderLeftColor:person?personColor(s.person):'#64748b',borderRadius:3,padding:12,marginTop:10},
              theme==='magazine'&&{backgroundColor:'#f5efe2',borderColor:'#d6c6a5',borderRadius:2,padding:16,marginTop:12},theme==='neon'&&{backgroundColor:'#0e7490',borderColor:'#22d3ee',borderRadius:8},theme==='pastel'&&{backgroundColor:'#fff',borderColor:'#ddd6fe',borderRadius:12},theme==='outline'&&{backgroundColor:'#fff',borderColor:'#111827',borderWidth:2,borderRadius:2},theme==='industrial'&&{backgroundColor:'#334155',borderColor:'#94a3b8',borderRadius:4},theme==='pop'&&{backgroundColor:'#facc15',borderColor:'#111',borderWidth:2,borderRadius:2},theme==='mint'&&{backgroundColor:'#99f6e4',borderColor:'#0f766e',borderRadius:10}
            ]}>
              <View style={S.between}>
                <View style={{flex:1}}>
                  <Text style={[S.shiftTitle,theme==='colorful'&&{color:'#7c2d12',fontSize:15},theme==='compact'&&{fontSize:13}]}>ZMIANA {s.shift}  ·  {shiftTime(currentWeekTimes,s.shift,s)}</Text>
                  <Text style={[S.personText,person&&{color:personColor(s.person)},theme==='colorful'&&{textAlign:'left',fontSize:17,marginTop:5},theme==='compact'&&{fontSize:13,textAlign:'left'},['pastel','outline','pop','mint'].includes(theme)&&!person&&{color:'#1f2937'}]}>{person?person.name:'WOLNA ZMIANA'}</Text>
                  <Text style={[S.personSub,theme==='colorful'&&{color:'#9a3412',textAlign:'left'},theme==='compact'&&{fontSize:9,textAlign:'left'},['pastel','outline','pop','mint'].includes(theme)&&{color:theme==='mint'?'#0f766e':theme==='pastel'?'#8b5b79':'#374151'}]}>{s.warehouse||d.warehouse||currentWeekWarehouse}</Text>
                </View>
                <Text style={S.lockText}>{s.locked?'🔒':'›'}</Text>
              </View>
              <SlotMarks day={di} slot={si}/>
            </TouchableOpacity>;
          })}
          <SlotMarks day={di}/>
        </View>;
      })}
    </View>
  );

  const scheduleGrid = (
    <View>
      {viewMode==='table' ? compactTable(false) : viewMode==='list' ? scheduleListView : currentWeek.map((d,di) => {
        const dateObj = addDays(weekStart,di);
        return (
          <View style={[
            S.day,isTodayDay(di)&&S.dayToday,
            viewTemplates.cards==='modern'&&{backgroundColor:'#f8fafc',borderColor:'#8b5cf6',borderWidth:2,borderRadius:8,padding:16},
            viewTemplates.cards==='compact'&&{backgroundColor:'#111827',borderColor:'#475569',padding:8,marginBottom:6,borderRadius:8},
            viewTemplates.cards==='bento'&&{backgroundColor:'#0f172a',borderColor:'#38bdf8',borderWidth:2,borderRadius:18,padding:18,marginBottom:16},
            viewTemplates.cards==='ticket'&&{backgroundColor:'#fff7ed',borderColor:'#ea580c',borderWidth:1,borderStyle:'dashed',borderRadius:4,padding:14,marginBottom:12},viewTemplates.cards==='neon'&&{backgroundColor:'#082f49',borderColor:'#22d3ee',borderWidth:1,borderRadius:12,padding:15},viewTemplates.cards==='pastel'&&{backgroundColor:['#fce7f3','#ede9fe','#dbeafe','#dcfce7','#fef3c7','#ffedd5','#cffafe'][di],borderColor:'#fff',borderWidth:2,borderRadius:18,padding:16},viewTemplates.cards==='outline'&&{backgroundColor:'#fff',borderColor:'#111827',borderWidth:3,borderRadius:2,padding:14},viewTemplates.cards==='industrial'&&{backgroundColor:'#273444',borderColor:'#94a3b8',borderWidth:2,borderRadius:4,padding:13},viewTemplates.cards==='pop'&&{backgroundColor:'#fff21a',borderColor:'#111',borderWidth:3,borderRadius:3,padding:14},viewTemplates.cards==='mint'&&{backgroundColor:'#d9fff3',borderColor:'#0f766e',borderWidth:2,borderRadius:16,padding:15}
          ]} key={d.dayIndex}>
            <SlotMarks day={di} slot="carry"/>
            <View style={S.between}>
              <View>
                <View style={S.dayTitleRow}><Text style={[S.dayTitle,viewTemplates.cards==='modern'&&{color:'#312e81',fontSize:24,letterSpacing:0.5},viewTemplates.cards==='compact'&&{fontSize:16},viewTemplates.cards==='bento'&&{color:'#e0f2fe',fontSize:27,letterSpacing:1.2},viewTemplates.cards==='ticket'&&{color:'#9a3412',fontSize:21,fontWeight:'900'},['pastel','outline','pop','mint'].includes(viewTemplates.cards)&&{color:viewTemplates.cards==='mint'?'#134e4a':viewTemplates.cards==='pastel'?'#56334c':'#111827',fontSize:19,letterSpacing:viewTemplates.cards==='outline'?1:0}]}>{DAYS[di]}</Text>{isTodayDay(di)&&<Text style={S.todayBadge}>DZISIAJ</Text>}</View>
                <Text style={[S.muted,viewTemplates.cards==='modern'&&{color:'#64748b'},viewTemplates.cards==='compact'&&{fontSize:10},['pastel','outline','pop','mint'].includes(viewTemplates.cards)&&{color:viewTemplates.cards==='mint'?'#0f766e':viewTemplates.cards==='pastel'?'#8b5b79':'#374151'}]}>{shortDate(dateObj)} · {d.warehouse || warehouse}</Text>
              </View>
              <Text style={[S.dayBadge,viewTemplates.cards==='modern'&&{backgroundColor:'#312e81',color:'#fff',borderRadius:5},viewTemplates.cards==='compact'&&{paddingHorizontal:7,paddingVertical:4,fontSize:10}]}>{d.shifts.filter(s=>s.person).length}/2</Text>
            </View>

            {d.shifts.map((s,si) => {
              const p = s.person ? PEOPLE[s.person] : null;
              return (
                <View key={s.id} style={[
                  S.shift,s.locked&&S.locked,
                  viewTemplates.cards==='modern'&&{backgroundColor:'#fff',borderColor:'#c4b5fd',borderRadius:6,padding:12},
                  viewTemplates.cards==='compact'&&{backgroundColor:'#1f2937',borderColor:'#475569',borderRadius:6,padding:7,marginTop:5},
                  viewTemplates.cards==='bento'&&{backgroundColor:'#1e293b',borderColor:'#334155',borderRadius:14,padding:14,marginTop:12},
                  viewTemplates.cards==='ticket'&&{backgroundColor:'#ffedd5',borderColor:'#fdba74',borderStyle:'dashed',borderRadius:3,padding:12,marginTop:10},viewTemplates.cards==='neon'&&{backgroundColor:'#0e7490',borderColor:'#22d3ee',borderRadius:8},viewTemplates.cards==='pastel'&&{backgroundColor:'#fff',borderColor:'#ddd6fe',borderRadius:12},viewTemplates.cards==='outline'&&{backgroundColor:'#fff',borderColor:'#111827',borderWidth:2,borderRadius:2},viewTemplates.cards==='industrial'&&{backgroundColor:'#334155',borderColor:'#94a3b8',borderRadius:4},viewTemplates.cards==='pop'&&{backgroundColor:'#facc15',borderColor:'#111',borderWidth:2,borderRadius:2},viewTemplates.cards==='mint'&&{backgroundColor:'#99f6e4',borderColor:'#0f766e',borderRadius:10}
                ]}>
                  <View style={S.between}>
                    <View>
                      <Text style={[S.shiftTitle,viewTemplates.cards==='modern'&&{color:'#312e81',fontSize:15},viewTemplates.cards==='compact'&&{fontSize:12},['pastel','outline','pop','mint','ticket','modern'].includes(viewTemplates.cards)&&{color:viewTemplates.cards==='mint'?'#134e4a':viewTemplates.cards==='pastel'?'#56334c':viewTemplates.cards==='ticket'?'#7c2d12':viewTemplates.cards==='modern'?'#312e81':'#111827'}]}>{viewTemplates.cards==='modern'?'ZMIANA '+s.shift:'Zmiana '+s.shift}</Text>
                      <Text style={[S.time,viewTemplates.cards==='modern'&&{color:'#6d28d9',fontWeight:'900'},viewTemplates.cards==='compact'&&{fontSize:10},['pastel','outline','pop','mint','ticket','modern'].includes(viewTemplates.cards)&&{color:viewTemplates.cards==='mint'?'#0f766e':viewTemplates.cards==='pastel'?'#8b5b79':viewTemplates.cards==='ticket'?'#9a3412':viewTemplates.cards==='modern'?'#6d28d9':'#374151'}]}>{shiftTime(currentWeekTimes,s.shift,s)}</Text>
                    </View>
                    <Text style={S.lockText}>{s.locked?'🔒':' '}</Text>
                  </View>

                  <TouchableOpacity
                    style={[
                      S.person,p&&{backgroundColor:personColor(s.person),borderLeftColor:personColor(s.person),borderLeftWidth:4},
                      viewTemplates.cards==='modern'&&{borderRadius:5,marginTop:7,padding:15},
                      viewTemplates.cards==='compact'&&{borderRadius:5,marginTop:5,padding:7}
                    ]}
                    onPress={()=>!readOnly && openShiftEditor(di,si)}
                  >
                    <Text style={[S.personText,p&&{color:contrastText(personColor(s.person))},viewTemplates.cards==='modern'&&{fontSize:18,letterSpacing:0.3},viewTemplates.cards==='compact'&&{fontSize:12}]}>{p ? p.name : 'WOLNA ZMIANA'}</Text>
                    <Text style={[S.personSub,p&&{color:contrastText(personColor(s.person)),opacity:0.9},viewTemplates.cards==='compact'&&{fontSize:9}]}>{s.warehouse || warehouse}</Text>
                  </TouchableOpacity>

                  <SlotMarks day={di} slot={si}/>
                  <View style={S.actions}>
                    <TouchableOpacity onPress={()=>!readOnly && toggleLock(di,si)}>
                      <Text style={S.actionText}>{s.locked?'Odblokuj':'Zablokuj'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={()=>!readOnly && openShiftEditor(di,si)}>
                      <Text style={S.actionText}>Edytuj</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={()=>!readOnly && removeShift(di,si)}>
                      <Text style={S.delete}>Usuń</Text>
                    </TouchableOpacity>
                  </View>
                  {s.person && cloudUser && <TouchableOpacity style={S.swapMini} disabled={swapBusy} onPress={()=>openSwapProposal(di,si,s.person)}><Text style={S.actionText}>🔄 Zaproponuj zamianę</Text></TouchableOpacity>}
                  {!readOnly && <TouchableOpacity style={S.swapMini} onPress={()=>openOff(di,si)}><Text style={S.actionText}>🏖️ Ustaw wolne</Text></TouchableOpacity>}
                </View>
              );
            })}
            <SlotMarks day={di}/>
          </View>
        );
      })}
    </View>
  );
  const fleetTabScope=tabScopeRef.current,fleetGeneration=globalReadGeneration();
  const fleetEnabled=personalAccess&&cloudUser?.role===cloudRole&&tab==='teraz'&&!rangeLogoutPending&&!rangeLogoutPendingRef.current;
  const fleetCurrent=()=>fleetEnabled&&tabScopeRef.current===fleetTabScope&&fleetTabScope.value==='teraz'&&
    globalReadCurrent()&&globalReadGeneration()===fleetGeneration;
  const fleetKey=JSON.stringify([globalReadEpoch,tabEpoch,fleetGeneration,cloudUser?.uid,cloudRole,guestMode]);
  const ownerOverlayEligible=personalAccess&&cloudRole==='employee'&&cloudUser.role==='employee'&&!rangeLogoutPending;
  const ownerAuthGeneration=reportIdentityRef.durationGeneration??0;
  const ownerLogoutGeneration=rangeLogoutPendingRef.durationGeneration??0;
  const ownerOverlayScopeRef=useRef(null);
  const ownerOverlayScopeKey=JSON.stringify([cloudUser?.uid,wkKey,ownerOverlayEligible,ownerAuthGeneration,ownerLogoutGeneration]);
  if(ownerOverlayScopeRef.current?.key!==ownerOverlayScopeKey)ownerOverlayScopeRef.current={key:ownerOverlayScopeKey};
  const ownerOverlayScope=ownerOverlayScopeRef.current;
  const ownerOverlayAuthorized=useCallback(()=>ownerOverlayScopeRef.current===ownerOverlayScope&&ownerOverlayEligible&&currentCloudUidRef.current===cloudUser?.uid&&
    cloudRoleRef.current==='employee'&&!guestModeRef.current&&!rangeLogoutPendingRef.current&&
    (reportIdentityRef.durationGeneration??0)===ownerAuthGeneration&&
    (rangeLogoutPendingRef.durationGeneration??0)===ownerLogoutGeneration,
    [ownerOverlayScope,ownerOverlayEligible,cloudUser?.uid,wkKey,ownerAuthGeneration,ownerLogoutGeneration]);
  const ownerGeometryConfirmed=!!weeks[wkKey]&&weekPlanValidation.ok&&scheduleExportOwnerRef.current===cloudUser?.uid;
  const scheduleLayerGrid=canViewMine ? <ScheduleLayers
    key={JSON.stringify([cloudUser.uid,cloudRole,cloudUser.personKey,wkKey])}
    scope={layerScope}
    days={currentWeek} times={currentWeekTimes} people={PEOPLE} graphicRef={scheduleGraphicRef} onSnapshot={receiveLayerSnapshot}>
    {scheduleGrid}
  </ScheduleLayers> : <View ref={scheduleGraphicRef} collapsable={false}>{scheduleGrid}</View>;
  const rangeSession=exportSessionRef.current;
  const rangeScope={uid:cloudUser?.uid||null,role:cloudRole,personKey:cloudUser?.personKey||null};
  const rangeScopeKey=JSON.stringify(rangeScope);
  const rangeSessionReady=!!rangeSession&&rangeSession.uid===rangeScope.uid&&currentCloudUidRef.current===rangeScope.uid;
  const rangeEligible=canViewMine&&!rangeLogoutPending&&!rangeLogoutPendingRef.current&&rangeSessionReady&&ready&&cloudSettingsReady&&
    !mainWriteBusy&&!mainWriteLockRef.current&&!cloudDirtyRef.current&&!cloudSettingsDirtyRef.current&&!scheduleConfirmation&&!offSaveLockRef.current;
  // A mode belongs to one exact authenticated scope and subscription session.
  // Temporary synchronization can suspend it, never transfer it to a new session.
  const scheduleRangeMode=canViewMine&&rangeSessionReady&&scheduleRangeSelection?.session===rangeSession&&scheduleRangeSelection.scope===rangeScopeKey
    ?scheduleRangeSelection.mode:'weekly';
  const rangeInitialPerson=scheduleRangeMode==='week'?scheduleRangeSelection?.person??null:null;
  const rangeBlockedReason=rangeLogoutPending||rangeLogoutPendingRef.current?'Trwa wylogowywanie.':!rangeSessionReady?'Oczekiwanie na potwierdzenie sesji.':
    !ready||!cloudSettingsReady?'Wczytywanie ustawień i grafiku z serwera.':
    mainWriteBusy||mainWriteLockRef.current||offSaveLockRef.current?'Trwa zapis grafiku.':
    cloudDirtyRef.current||cloudSettingsDirtyRef.current||scheduleConfirmation?'Grafik lub ustawienia oczekują potwierdzenia serwera.':'';
  const previousRangeAuth=rangeAuthRef.current;
  if(!previousRangeAuth||previousRangeAuth.session!==rangeSession||previousRangeAuth.scope!==rangeScopeKey||
    previousRangeAuth.eligible!==rangeEligible||previousRangeAuth.mode!==scheduleRangeMode||previousRangeAuth.person!==rangeInitialPerson)
    rangeAuthRef.current={session:rangeSession,scope:rangeScopeKey,eligible:rangeEligible,mode:scheduleRangeMode,person:rangeInitialPerson};
  const rangeContext=rangeAuthRef.current;
  const rangeAuthorized=()=>!rangeLogoutPendingRef.current&&rangeAuthRef.current===rangeContext&&rangeContext.eligible===true&&
    exportSessionRef.current===rangeSession&&currentCloudUidRef.current===rangeScope.uid&&
    !mainWriteLockRef.current&&!cloudDirtyRef.current&&!cloudSettingsDirtyRef.current&&!offSaveLockRef.current;
  const selectScheduleRangeMode=(next,person=null)=>{
    if(!canViewMine||rangeLogoutPendingRef.current||rangeAuthRef.current!==rangeContext||exportSessionRef.current!==rangeSession||
      currentCloudUidRef.current!==rangeScope.uid||!['weekly','week','two','month'].includes(next))return;
    if(person!==null&&(next!=='week'||!Object.prototype.hasOwnProperty.call(PEOPLE,person)||person==='all'||
      (!canViewKamag&&person!==rangeScope.personKey)))return;
    if(next!=='weekly'&&!rangeAuthorized())return;
    if(next===scheduleRangeMode&&person===rangeInitialPerson&&(next!=='weekly'||scheduleRangeSelection===null))return;
    rangeAuthRef.current=null;
    setScheduleRangeSelection(next==='weekly'?null:{session:rangeSession,scope:rangeScopeKey,mode:next,person});
    return true;
  };
  // The legacy weekly snapshot contains slot intersections, not whole KAMAG
  // intervals. Personal Android JPG/PDF uses the existing confirmed range
  // reader instead of inferring a plan from clipped or DST-ambiguous badges.
  const personalWeeklyExportAvailable=Platform.OS==='android'&&canViewMine&&sharePerson!=='all'&&
    Object.prototype.hasOwnProperty.call(PEOPLE,sharePerson)&&(canViewKamag||sharePerson===rangeScope.personKey);
  const openPersonalWeeklyExport=()=>{
    if(!personalWeeklyExportAvailable||!rangeAuthorized()||!requireConfirmedLayerExport(layerExportState))return;
    if(selectScheduleRangeMode('week',sharePerson))setExportModal(false);
  };
  const schedule = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:130}}>
      {header}
      {!readOnly&&!weekPlanValidation.ok&&<><Text accessibilityRole="alert" style={[S.helpLine,{color:'#f59e0b'}]}>Niepotwierdzony system lub niespójne godziny tego tygodnia. Sprawdź ustawienia przed zapisem.</Text>{hasSupportedWeekSystem(currentWeekConfig.hours)&&<TouchableOpacity style={S.generateFull} onPress={()=>changeHours(Number(currentWeekHours))}><Text style={S.btnText}>SPRAWDŹ I NAPRAW GODZINY TYGODNIA</Text></TouchableOpacity>}</>}
      {canViewMine&&<ScheduleRangeSelector mode="weekly" onMode={selectScheduleRangeMode} blockedReason={rangeEligible?'':rangeBlockedReason||'Oczekiwanie na potwierdzenie grafiku.'}/>}
      <TouchableOpacity
        style={[S.generateFull,{marginTop:8,marginBottom:12,minHeight:48,justifyContent:'center',backgroundColor:'#263858'}]}
        onPress={()=>setShowScheduleControls(value=>!value)}
        accessibilityRole="button"
        accessibilityState={{expanded:showScheduleControls}}
      >
        <Text style={S.btnText}>{showScheduleControls?'▲ UKRYJ OPCJE GRAFIKU':'⚙️ POKAŻ OPCJE GRAFIKU'}</Text>
      </TouchableOpacity>
      {showScheduleControls ? (
        <View>
        <Text style={S.section}>Przedziały godzinowe całego tygodnia</Text>
        <Text style={S.helpLine}>Zmień godziny obu zmian dla wszystkich 7 dni. Nie wymaga to ponownego generowania grafiku i nie zmienia obsady.</Text>
        <View style={S.timeBox}>
          {[
            {label:'I zmiana',start:'s1',end:'e1'},
            {label:'II zmiana',start:'s2',end:'e2'}
          ].map(item=><View key={item.label} style={S.timeRow}>
            <Text style={S.white}>{item.label}</Text>
            <TextInput value={weekTimesDraft[item.start]} onChangeText={value=>setWeekTimesDraft(prev=>({...prev,[item.start]:value.replace(/[^0-9:]/g,'').slice(0,5)}))} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="06:00" placeholderTextColor="#777" style={[S.input,{flex:1}]}/>
            <Text style={S.sep}>→</Text>
            <TextInput value={weekTimesDraft[item.end]} onChangeText={value=>setWeekTimesDraft(prev=>({...prev,[item.end]:value.replace(/[^0-9:]/g,'').slice(0,5)}))} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="16:00" placeholderTextColor="#777" style={[S.input,{flex:1}]}/>
          </View>)}
        </View>
        <TouchableOpacity disabled={readOnly} style={[S.generateFull,readOnly&&{opacity:0.45}]} onPress={changeWeekTimes}>
          <Text style={S.btnText}>ZAPISZ GODZINY CAŁEGO TYGODNIA</Text>
        </TouchableOpacity>
  
        <Text style={S.section}>Godziny pracy w całym tygodniu</Text>
        <View style={S.row}>
          {[8,10,12].map(h=>
            <TouchableOpacity key={h} style={[S.btn,currentWeekHours===h&&S.active]} onPress={()=>changeHours(h)}>
              <Text style={S.btnText}>{h} H</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={S.generate} onPress={regenerate}>
            <Text style={S.btnText}>⚡ GENERUJ</Text>
          </TouchableOpacity>
        </View>
  
        <Text style={S.section}>Magazyn całego tygodnia</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
          {WAREHOUSES.map(w=><TouchableOpacity key={w} style={[S.chip,currentWeekWarehouse===w&&S.active]} onPress={()=>changeWeekWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}
        </ScrollView>
  
        <TouchableOpacity style={[S.generateFull,{marginTop:0,marginBottom:12,minHeight:48}]} onPress={openTemplateDialog}><Text style={S.btnText}>🎨 WYBIERZ SZABLONY WYGLĄDU</Text></TouchableOpacity>

        <View style={{marginTop:10,paddingTop:10,borderTopWidth:1,borderTopColor:'#303745'}}>
          <Text style={S.section}>⚙️ Ustawienia generatora</Text>
          <Text style={S.helpLine}>Ustawienia przeniesione z zakładki Ustawienia. Zmiany nadal korzystają z dotychczasowych zapisów, uprawnień i reguł generatora.</Text>
      <Text style={S.section}>Rotacja</Text>
      <View style={S.row}>
        {['P','M'].map(k=>
          <TouchableOpacity key={k} style={[S.btn,rotation===k&&S.active]} onPress={()=>changeRotation(k)}>
            <Text style={S.btnText}>Start: {PEOPLE[k].name}</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={S.section}>Domyślny magazyn</Text>
      {WAREHOUSES.map(w=>
        <TouchableOpacity key={w} style={[S.option,warehouse===w&&S.optionActive]} onPress={()=>changeWeekWarehouse(w)}>
          <Text style={S.optionText}>{w}</Text>
          {warehouse===w&&<Text style={S.check}>✓</Text>}
        </TouchableOpacity>
      )}

      <Text style={S.section}>Godziny zmian: {hours} h</Text>
      <View style={S.timeBox}>
        <View style={S.timeRow}>
          <Text style={S.white}>I</Text>
          <TextInput value={weekTimesDraft.s1} onChangeText={v=>setWeekTimesDraft(t=>({...t,s1:v}))} style={S.input} placeholder="06:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={weekTimesDraft.e1} onChangeText={v=>setWeekTimesDraft(t=>({...t,e1:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
        </View>
        <View style={S.timeRow}>
          <Text style={S.white}>II</Text>
          <TextInput value={weekTimesDraft.s2} onChangeText={v=>setWeekTimesDraft(t=>({...t,s2:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={weekTimesDraft.e2} onChangeText={v=>setWeekTimesDraft(t=>({...t,e2:v}))} style={S.input} placeholder="02:00" placeholderTextColor="#777"/>
        </View>
      </View>

      <TouchableOpacity style={S.generateFull} onPress={regenerate}>
        <Text style={S.btnText}>⚡ ZASTOSUJ I PRZELICZ GRAFIK</Text>
      </TouchableOpacity>

      <Text style={S.section}>⚡ Warunki generatora</Text>
      <Text style={S.helpLine}>Ustaw reguły MUSI, NIE MOŻE, PREFERUJE oraz liczbę zmian dla pracownika.</Text>
      <TouchableOpacity disabled={readOnly} style={[S.generateFull,readOnly&&{opacity:0.45}]} onPress={()=>setConditionModal(true)}><Text style={S.btnText}>⚙️ ZARZĄDZAJ WARUNKAMI ({conditions.length})</Text></TouchableOpacity>

      {CENTRAL_API_ENABLED && cloudRole==='admin' && <>
        <Text style={S.section}>⚙️ Automatyczne generowanie tygodni</Text>
        <Text style={S.helpLine}>Opcja administratora. Po włączeniu aplikacja przygotowuje kolejne 4 tygodnie na podstawie ustawień bieżącego tygodnia. Pracownicy mają tylko podgląd.</Text>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Generuj kolejne tygodnie automatycznie</Text><Text style={S.muted}>{autoGenerateWeeks?'🟢 WŁĄCZONE':'🔴 WYŁĄCZONE'}</Text></View>
          <TouchableOpacity style={[S.btn,autoGenerateWeeks&&S.active]} onPress={()=>setAutoGenerateWeeks(v=>!v)}><Text style={S.btnText}>{autoGenerateWeeks?'WŁĄCZONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Zezwalaj na 24h / dwie zmiany tej samej osoby</Text><Text style={S.muted}>{allow24h?'🟢 DOZWOLONE':'🔴 ZABLOKOWANE'}</Text></View>
          <TouchableOpacity style={[S.btn,allow24h&&S.active]} onPress={()=>setAllow24h(v=>!v)}><Text style={S.btnText}>{allow24h?'DOZWOLONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <Text style={S.section}>🔔 Propozycje zamian {proposals.filter(p=>p.status==='pending').length ? `(${proposals.filter(p=>p.status==='pending').length})` : ''}</Text>
        {proposals.filter(p=>p.status==='pending').slice(0,10).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{PEOPLE[p.fromPerson]?.name || p.fromEmail} ↔ {PEOPLE[p.toPerson]?.name || 'pracownik'}</Text>
          <Text style={S.helpLine}>{formatProposalDay(p.weekKey,p.fromDay)} · zm. {p.fromShift} → {formatProposalDay(p.weekKey,p.toDay)} · zm. {p.toShift}</Text>
          <View style={S.row}><TouchableOpacity style={S.generate} onPress={()=>approveProposal(p)}><Text style={S.btnText}>✅ ZATWIERDŹ</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>rejectProposal(p.id)}><Text style={S.btnText}>❌ ODRZUĆ</Text></TouchableOpacity></View>
        </View>)}
      </>}

      {CENTRAL_API_ENABLED && cloudRole!=='admin' && <>
        <Text style={S.section}>🔄 Moje propozycje zamian</Text>
        {proposals.slice(0,8).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{p.status==='pending'?'🟡 Oczekuje':p.status==='approved'?'🟢 Zatwierdzona':'🔴 Odrzucona'}</Text>
          <Text style={S.helpLine}>{formatProposalDay(p.weekKey,p.fromDay)} · zm. {p.fromShift} ↔ {formatProposalDay(p.weekKey,p.toDay)} · zm. {p.toShift} · {PEOPLE[p.toPerson]?.name || ''}</Text>
        </View>)}
      </>}
        </View>

        </View>
      ) : null}

      <View style={S.weekSummary}>
        <View style={S.weekSummaryItem}><Text style={S.weekSummaryValue}>{occupiedShifts}/14</Text><Text style={S.weekSummaryLabel}>obsadzone</Text></View>
        <View style={S.weekSummaryDivider}/>
        <View style={S.weekSummaryItem}><Text style={S.weekSummaryValue}>{freeShifts}</Text><Text style={S.weekSummaryLabel}>wolne</Text></View>
        <View style={S.weekSummaryDivider}/>
        <View style={S.weekSummaryItem}><Text style={S.weekSummaryValue}>{currentWeekHours} h</Text><Text style={S.weekSummaryLabel}>system</Text></View>
        <TouchableOpacity style={S.todayMini} onPress={todayWeek}><Text style={S.todayMiniText}>📍 DZIŚ</Text></TouchableOpacity>
      </View>

      <View style={S.row}>
        <TouchableOpacity style={S.weekBtn} onPress={()=>moveWeek(-1)}><Text style={S.btnText}>‹ Poprzedni</Text></TouchableOpacity>
        <TouchableOpacity style={S.weekBtn} onPress={()=>moveWeek(1)}><Text style={S.btnText}>Następny ›</Text></TouchableOpacity>
      </View>

      {swapNotice?.scope===globalReadScope&&swapNotice?.generation===globalReadGeneration()&&swapNotice?.weekKey===wkKey&&swapNotice?.weekEpoch===swapWeekEpoch&&<Text accessibilityLiveRegion="polite" style={S.helpLine}>{swapNotice.text}</Text>}
      <TouchableOpacity style={S.swapBtn} onPress={()=>setTab('ustawienia')}>
        <Text style={S.btnText}>🔄 Zamiana i edycja zmian</Text>
      </TouchableOpacity>

      <View style={S.row}>
        <TouchableOpacity style={[S.btn,{flex:1},viewMode==='table'&&S.active]} onPress={()=>setViewMode('table')}><Text style={S.btnText}>▦ TABELA</Text></TouchableOpacity>
        <TouchableOpacity style={[S.btn,{flex:1},viewMode==='list'&&S.active]} onPress={()=>setViewMode('list')}><Text style={S.btnText}>☰ LISTA</Text></TouchableOpacity>
        <TouchableOpacity style={[S.btn,{flex:1},viewMode==='cards'&&S.active]} onPress={()=>setViewMode('cards')}><Text style={S.btnText}>▣ KARTY</Text></TouchableOpacity>
      </View>
      {ownerOverlayEligible?<OwnerRead key={JSON.stringify([cloudUser.uid,wkKey,ownerAuthGeneration,ownerLogoutGeneration])}
        user={cloudUser} week={wkKey} days={currentWeek} times={currentWeekTimes} geometryConfirmed={ownerGeometryConfirmed}
        authorizeParent={ownerOverlayAuthorized} onOverlayIntent={ownerOverlayIntent}>{scheduleLayerGrid}</OwnerRead>:scheduleLayerGrid}
      <View style={[S.row,{marginTop:4}]}>
        <TouchableOpacity style={[S.generate,{minWidth:105}]} onPress={openReadyScheduleExport}><Text style={S.btnText}>📤 UDOSTĘPNIJ GRAFIK</Text></TouchableOpacity>
        <TouchableOpacity style={[S.btn,{flex:1,minWidth:105}]} onPress={saveScheduleJpg}><Text style={S.btnText}>💾 ZAPISZ JPG</Text></TouchableOpacity>
        <TouchableOpacity style={[S.btn,{flex:1,minWidth:105}]} onPress={saveWeeklySummaryJpg}><Text style={S.btnText}>📊 PODSUMOWANIE JPG</Text></TouchableOpacity>
      </View>
      <View ref={summaryExportRef} collapsable={false} style={[{position:'absolute',left:-10000,top:0,width:summaryTemplate==='industrial'?420:summaryTemplate==='pop'||summaryTemplate==='mint'?390:340,padding:18,borderRadius:12},summaryTemplate==='neon'&&{backgroundColor:'#071521',borderWidth:2,borderColor:'#22d3ee'},summaryTemplate==='pastel'&&{backgroundColor:'#f5f0ff',borderRadius:20,borderWidth:1,borderColor:'#c4b5fd'},summaryTemplate==='outline'&&{backgroundColor:'#fff',borderWidth:3,borderColor:'#111827',borderRadius:2},summaryTemplate==='industrial'&&{backgroundColor:'#273444',borderWidth:2,borderColor:'#94a3b8',borderRadius:4},summaryTemplate==='pop'&&{backgroundColor:'#fff21a',borderWidth:3,borderColor:'#111',borderRadius:3},summaryTemplate==='mint'&&{backgroundColor:'#d9fff3',borderWidth:2,borderColor:'#0f766e'},summaryTemplate==='classic'&&{backgroundColor:'#fff',borderWidth:1,borderColor:'#e2e8f0'}]}>
        <Text style={{color:summaryTemplate==='neon'?'#a5f3fc':summaryTemplate==='industrial'?'#f8fafc':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#115e59':summaryTemplate==='pastel'?'#5b21b6':'#172033',fontSize:summaryTemplate==='pop'?24:20,fontWeight:'900',textAlign:'center',letterSpacing:summaryTemplate==='industrial'?2:0}}>PODSUMOWANIE TYGODNIA</Text>
        <Text style={{color:['neon','industrial'].includes(summaryTemplate)?'#cbd5e1':'#64748b',fontSize:12,textAlign:'center',marginTop:4}}>{`${weekStart.getDate()}.${weekStart.getMonth()+1}.${weekStart.getFullYear()}-${addDays(weekStart,6).getDate()}.${addDays(weekStart,6).getMonth()+1}.${addDays(weekStart,6).getFullYear()}`}</Text>
        <View style={{height:summaryTemplate==='outline'||summaryTemplate==='industrial'||summaryTemplate==='pop'?3:1,backgroundColor:summaryTemplate==='neon'?'#22d3ee':summaryTemplate==='industrial'?'#94a3b8':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#0f766e':summaryTemplate==='pastel'?'#c4b5fd':'#e2e8f0',marginVertical:12}} />
        <View style={{flexDirection:'row',justifyContent:'space-between',borderBottomWidth:summaryTemplate==='outline'||summaryTemplate==='pop'?2:1,borderBottomColor:summaryTemplate==='neon'?'#155e75':summaryTemplate==='industrial'?'#64748b':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#0f766e':'#cbd5e1',paddingBottom:6,marginBottom:6}}><Text style={{color:['neon','industrial'].includes(summaryTemplate)?'#e2e8f0':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#115e59':summaryTemplate==='pastel'?'#5b21b6':'#334155',fontSize:12,fontWeight:'900'}}>Pracownik</Text><Text style={{color:['neon','industrial'].includes(summaryTemplate)?'#e2e8f0':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#115e59':summaryTemplate==='pastel'?'#5b21b6':'#334155',fontSize:12,fontWeight:'900'}}>Zmiany</Text></View>
        {getWeeklySummaryLines().map(item=><View key={item.key} style={{flexDirection:'row',justifyContent:'space-between',paddingVertical:7,paddingHorizontal:summaryTemplate==='pastel'||summaryTemplate==='mint'?8:4,marginBottom:summaryTemplate==='pastel'||summaryTemplate==='mint'?4:0,backgroundColor:summaryTemplate==='pastel'?'#ede9fe':summaryTemplate==='mint'?'#ccfbf1':summaryTemplate==='neon'?'#0c2434':summaryTemplate==='industrial'?'#334155':summaryTemplate==='pop'?'#fff9a6':'transparent',borderRadius:summaryTemplate==='pastel'||summaryTemplate==='mint'?9:summaryTemplate==='industrial'?3:0,borderBottomWidth:summaryTemplate==='outline'?1:0,borderColor:'#111827'}}><Text style={{color:['neon','industrial'].includes(summaryTemplate)?'#f8fafc':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#115e59':summaryTemplate==='pastel'?'#4c1d95':'#172033',fontSize:14,fontWeight:'700',flex:1}}>{item.name}</Text><Text style={{color:['neon','industrial'].includes(summaryTemplate)?'#f8fafc':summaryTemplate==='pop'?'#111':summaryTemplate==='mint'?'#115e59':summaryTemplate==='pastel'?'#4c1d95':'#172033',fontSize:14,fontWeight:'900',width:48,textAlign:'right'}}>{item.count}</Text></View>)}
      </View>
    </ScrollView>
  );

  const adminRosterTabScope=tabScopeRef.current,adminRosterGeneration=globalReadGeneration();
  const adminRosterEnabled=personalAccess&&cloudUser?.role==='admin'&&cloudRole==='admin'&&tab==='ustawienia'&&!rangeLogoutPending&&!rangeLogoutPendingRef.current;
  const adminRosterCurrent=()=>adminRosterEnabled&&tabScopeRef.current===adminRosterTabScope&&adminRosterTabScope.value==='ustawienia'&&
    globalReadCurrent()&&globalReadGeneration()===adminRosterGeneration;
  const adminRosterScopeKey=JSON.stringify([globalReadEpoch,tabEpoch,adminRosterGeneration,cloudUser?.uid,cloudRole,guestMode]);

  const baseTargetCountsForSummary = person => {
    const base = generateWeek(currentWeekConfig.rotation || rotation,currentWeekWarehouse);
    return base.reduce((count,day)=>count + (day.shifts || []).filter(s=>s.person===person).length,0);
  };

  // A local remembered person is not an authenticated identity. In the
  // central app, only the current confirmed account may disclose pay/summary.
  const summaryWeekConfirmed=!CENTRAL_API_ENABLED||(
    !!cloudUser?.uid&&scheduleExportOwnerRef.current===cloudUser.uid&&globalReadCurrent()&&
    summaryWeekConfirmationRef.current?.scope===globalReadScope&&
    summaryWeekConfirmationRef.current.generation===globalReadGeneration()&&
    summaryWeekConfirmationRef.current.weeks.has(wkKey)&&Object.hasOwn(weeks,wkKey)&&
    !mainWriteBusy&&!mainWriteLockRef.current&&!localDirtyShiftKeysRef.current[wkKey]?.length&&!localDirtyWeekConfigRef.current[wkKey]);
  const summaryAllowed=!guestMode&&!guestModeRef.current&&!rangeLogoutPending&&!rangeLogoutPendingRef.current&&
    (cloudRole==='admin'||cloudRole==='employee')&&(!CENTRAL_API_ENABLED||
      personalAccess&&cloudUser.role===cloudRole&&cloudRoleRef.current===cloudRole&&reportIdentityRef.current===reportIdentityFor(cloudUser)&&
      (cloudRole==='admin'||ACTIVE_PERSON_KEYS.includes(cloudUser.personKey)));
  const summaryViewPerson = !summaryAllowed ? null : cloudRole==='admin' ? summaryPerson : CENTRAL_API_ENABLED ? cloudUser.personKey : myPerson;
  const selectedSummaryKeys = summaryViewPerson===null ? [] : summaryViewPerson==='all' ? PERSON_KEYS : [summaryViewPerson];
  const selectedWorkDays = summaryViewPerson===null||summaryViewPerson==='all' ? [] : currentWeek.map((d,i) => {
    const shifts = d.shifts.filter(s => s.person === summaryViewPerson);
    return shifts.length ? {day:DAYS[i],date:shortDate(addDays(weekStart,i)),shifts} : null;
  }).filter(Boolean);


const settings = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:110}}>
      {header}
      {guestMode&&<View style={S.option}>
        <View style={{flex:1}}><Text style={S.optionText}>Tryb gościa</Text><Text style={S.muted}>Zaloguj się, aby uzyskać dostęp do swojego konta.</Text></View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Wróć do logowania" style={S.btn} onPress={returnToLogin}><Text style={S.btnText}>ZALOGUJ SIĘ</Text></TouchableOpacity>
      </View>}
      {CENTRAL_API_ENABLED && cloudUser && cloudRole==='admin' && Platform.OS==='web' && <View style={S.option}>
        <View style={{flex:1}}>
          <Text style={S.section}>🔗 Publiczne linki do grafików</Text>
          <Text style={S.helpLine}>Każdy link otwiera osobną stronę podglądu bez logowania. Możesz przekazać go pracownikowi przez SMS lub WhatsApp. Osoba posiadająca link może zobaczyć przypisany grafik oraz przełączyć się na widok wszystkich pracowników.</Text>
          {[
            {key:'P',name:PEOPLE.P?.name||'Paweł'},
            {key:'M',name:PEOPLE.M?.name||'Mateusz'},
            {key:'L',name:PEOPLE.L?.name||'Łukasz'}
          ].map(person=><View key={person.key} style={[S.between,{alignItems:'center',paddingVertical:8,borderBottomWidth:1,borderBottomColor:'#26364e'}]}>
            <View style={{flex:1}}>
              <Text style={S.optionText}>{person.name}</Text>
              <Text selectable style={S.muted}>{typeof window!=='undefined' ? window.location.origin+window.location.pathname+'?pracownik='+person.key : '?pracownik='+person.key}</Text>
            </View>
            <TouchableOpacity style={S.btn} onPress={async()=>{
              const url=window.location.origin+window.location.pathname+'?pracownik='+person.key;
              try{await Clipboard.setStringAsync(url);Alert.alert('Link skopiowany',url);}
              catch{Alert.alert('Nie udało się skopiować linku','Spróbuj skopiować adres wyświetlony obok nazwiska.');}
            }}><Text style={S.btnText}>KOPIUJ</Text></TouchableOpacity>
          </View>)}
        </View>
      </View>}

      {CENTRAL_API_ENABLED && cloudUser && cloudRole==='admin' && <AdminUsersPanel cloudUser={cloudUser} rosterEnabled={adminRosterEnabled} rosterCurrent={adminRosterCurrent} rosterScopeKey={adminRosterScopeKey} rosterSlotRef={adminRosterSlotRef}/>} 
      {(!CENTRAL_API_ENABLED || cloudRole==='admin') && <>
        <Text style={S.section}>📅 Cotygodniowe podsumowanie</Text>
        <Text style={S.helpLine}>Domyślnie raport jest przypominany w każdą niedzielę o 20:00. Możesz przesunąć tylko najbliższy termin, bez zmiany stałego harmonogramu.</Text>
        <View style={S.option}>
          <Text style={S.optionText}>Stały harmonogram</Text>
          <Text style={S.muted}>Niedziela · 20:00</Text>
        </View>
        {weeklySummaryOverride ? <View style={[S.option,{borderColor:'#467ff1'}]}>
          <View style={{flex:1}}>
            <Text style={S.optionText}>Jednorazowy termin aktywny</Text>
            <Text style={S.muted}>{weeklySummaryOverride.date} · {weeklySummaryOverride.time}</Text>
          </View>
          <Text style={{color:'#75a1ff',fontWeight:'900'}}>ZMIENIONO</Text>
        </View> : <Text style={S.muted}>Najbliższy raport użyje terminu niedziela 20:00.</Text>}
        <Text style={S.fieldLabel}>Nowa data najbliższego raportu (RRRR-MM-DD)</Text>
        <TextInput value={weeklySummaryDateDraft} onChangeText={setWeeklySummaryDateDraft} placeholder="2026-12-13" placeholderTextColor="#777" style={S.input}/>
        <Text style={S.fieldLabel}>Nowa godzina (GG:MM)</Text>
        <TextInput value={weeklySummaryTimeDraft} onChangeText={setWeeklySummaryTimeDraft} placeholder="20:00" placeholderTextColor="#777" style={S.input}/>
        <TouchableOpacity style={S.generateFull} onPress={saveWeeklySummaryOverride}>
          <Text style={S.btnText}>🕒 ZAPISZ JEDNORAZOWĄ ZMIANĘ</Text>
        </TouchableOpacity>
        {weeklySummaryOverride && <TouchableOpacity style={[S.btn,{marginTop:8}]} onPress={clearWeeklySummaryOverride}>
          <Text style={S.btnText}>↩️ ANULUJ ZMIANĘ I WRÓĆ DO NIEDZIELI 20:00</Text>
        </TouchableOpacity>}
        <TouchableOpacity style={[S.btn,{marginTop:8}]} onPress={openWeeklySummaryPreview}>
          <Text style={S.btnText}>👁️ PODGLĄD / GENERUJ RAPORT TERAZ</Text>
        </TouchableOpacity>
      </>}

      <Text style={S.section}>🧹 Szybkie czyszczenie grafiku</Text>
      <Text style={S.helpLine}>Możesz usunąć obsadę tylko jednej zmiany w całym tygodniu albo wyczyścić cały tydzień. Godziny i magazyny pozostają bez zmian.</Text>
      <TouchableOpacity style={[S.danger,{marginTop:0}]} onPress={()=>clearWholeWeekShift(1)}><Text style={S.btnText}>WYCZYŚĆ I ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={()=>clearWholeWeekShift(2)}><Text style={S.btnText}>WYCZYŚĆ II ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={clearCurrentWeek}><Text style={S.btnText}>WYCZYŚĆ CAŁY TYDZIEŃ</Text></TouchableOpacity>

      {!guestMode&&!guestModeRef.current&&<>
      <Text style={S.section}>Mój profil</Text>
      <Text style={S.helpLine}>Przypisanie P/M/L jest kontrolowane przez administratora i nie może być zmieniane przez pracownika.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
        {ACTIVE_PERSON_KEYS.map(k=><TouchableOpacity key={k} disabled={CENTRAL_API_ENABLED} style={[S.chip,myPerson===k&&{backgroundColor:personColor(k)},CENTRAL_API_ENABLED&&{opacity:myPerson===k?1:0.45}]} onPress={()=>!CENTRAL_API_ENABLED&&setMyPerson(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}
      </ScrollView>
      </>}

      {(cloudRole==='admin' || !CENTRAL_API_ENABLED) && <>
        <Text style={S.section}>👥 Pracownicy wpisywani do grafiku</Text>
        <Text style={S.helpLine}>Edytuj nazwiska, dodawaj pracowników oraz archiwizuj nieaktywnych. Archiwizacja zachowuje wszystkie stare grafiki i rozliczenia, a wyłącza pracownika z nowych przydziałów.</Text>
        {PERSON_KEYS.map(key=><View key={key} style={S.option}>
          <View style={{flex:1}}>
            <Text style={S.optionText}>{PEOPLE[key].name}</Text>
            <Text style={S.muted}>{key.startsWith('E_')?(customPeople[key]?.archived?'Zarchiwizowany pracownik':'Dodatkowy pracownik'):'Pracownik bazowy'}</Text>
          </View>
          <TouchableOpacity style={S.btn} onPress={()=>openEmployeeEditor(key)}><Text style={S.btnText}>EDYTUJ</Text></TouchableOpacity>
          {key.startsWith('E_')&&<TouchableOpacity style={[S.btn,{marginLeft:6}]} onPress={()=>archiveEmployee(key)}><Text style={S.btnText}>{customPeople[key]?.archived?'PRZYWRÓĆ':'ARCHIWIZUJ'}</Text></TouchableOpacity>}
        </View>)}
        <TouchableOpacity style={S.generateFull} onPress={()=>openEmployeeEditor(null)}><Text style={S.btnText}>➕ DODAJ PRACOWNIKA</Text></TouchableOpacity>
      </>}
      <Text style={S.section}>Kolory pracowników</Text>
      <Text style={S.helpLine}>Wybierz kolor, którym pracownik będzie oznaczany w grafiku, tabeli oraz udostępnianym JPG/PDF.</Text>
      {PERSON_KEYS.map(k => (
        <TouchableOpacity key={k} style={[S.option,{borderLeftColor:personColor(k),borderLeftWidth:6}]} onPress={()=>!readOnly && setColorPerson(k)}>
          <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
            <View style={[S.colorPreview,{backgroundColor:personColor(k)}]} />
            <Text style={S.optionText}>{PEOPLE[k].name}</Text>
          </View>
          <Text style={S.muted}>{personColor(k)}</Text>
        </TouchableOpacity>
      ))}

      {CENTRAL_API_ENABLED && cloudUser && <>
        <Text style={S.section}>Wspólny grafik online</Text>
        <View style={S.option}><Text style={S.optionText}>☁️ Status</Text><Text style={S.muted}>{cloudRole==='admin'?'Administrator':'Tylko odczyt'}</Text></View>
        <TouchableOpacity style={S.option} onPress={cloudLogout}><Text style={S.optionText}>🚪 Wyloguj</Text><Text style={S.muted}>{cloudUser.email}</Text></TouchableOpacity>
      </>}

      {Platform.OS==='android' && <>
        <Text style={S.section}>Aktualizacje aplikacji</Text>
        <TouchableOpacity disabled={updateCheckBusy} style={[S.option,updateCheckBusy&&{opacity:0.55}]} onPress={checkForAppUpdateNow}>
          <Text style={S.optionText}>🔄 Sprawdź aktualizacje teraz</Text>
          <Text style={S.muted}>{updateCheckBusy?'Sprawdzanie…':'v'+APP_VERSION}</Text>
        </TouchableOpacity>
        {!!updateCheckMessage && <Text style={S.helpLine}>{updateCheckMessage}</Text>}
      </>}

      <Text style={S.section}>Bezpieczeństwo i dane</Text>
      <TouchableOpacity style={S.option} onPress={()=>{setPinEntry('');setPinModal(true)}}>
        <Text style={S.optionText}>🔐 PIN aplikacji</Text>
        <Text style={S.muted}>{pinEnabled?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={()=>!readOnly && setDark(v=>!v)}>
        <Text style={S.optionText}>🌙 Tryb ciemny</Text>
        <Text style={S.muted}>{dark?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.danger} onPress={resetAll}>
        <Text style={S.btnText}>WYCZYŚĆ DANE APLIKACJI</Text>
      </TouchableOpacity>
    </ScrollView>
  );

  const locatorSettings = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:110}}>
      {header}
      <View style={[S.settingsHero,{borderColor:'#315f9e'}]}>
        <Text style={S.settingsEyebrow}>LOKALIZATOR</Text>
        <Text style={S.settingsTitle}>📍 Nadajnik GPS</Text>
        <Text style={S.settingsSub}>Ten profil służy wyłącznie do udostępniania lokalizacji telefonu służbowego.</Text>
      </View>
      <Text style={S.section}>📍 Nadajnik GPS telefonu służbowego</Text>
      {cloudRole==='admin' ? (
        <View style={S.option}><View style={{flex:1}}><Text style={S.optionText}>🚗 Samochody, telefony i przypisania</Text><Text style={S.muted}>Zarządzaj nimi w panelu „Flota i telefony GPS” powyżej.</Text></View><Text style={{color:'#75a1ff',fontWeight:'900'}}>API</Text></View>
      ) : <>
        <Text style={S.helpLine}>Telefon lokalizatora nie wybiera już auta lokalnie. Administrator przypisuje samochód do telefonu w centralnym panelu.</Text>
        <Text style={S.helpLine}>Wklej jednorazowy token urządzenia wygenerowany przy dodawaniu telefonu.</Text>
        <TextInput value={locationDeviceToken} onChangeText={setLocationDeviceTokenState} secureTextEntry autoCapitalize="none" placeholder="TOKEN URZĄDZENIA" placeholderTextColor="#777" style={[S.input,{marginBottom:8}]}/>
        <TouchableOpacity style={[S.generateFull,{marginTop:0,opacity:locationDeviceToken.trim()?1:0.45}]} disabled={!locationDeviceToken.trim()} onPress={async()=>{await setLocationDeviceToken(locationDeviceToken.trim());Alert.alert('GPS','Token urządzenia zapisany. Teraz można uruchomić nadajnik GPS.');}}>
          <Text style={S.btnText}>💾 ZAPISZ TOKEN URZĄDZENIA</Text>
        </TouchableOpacity>
      </>}
      <View style={S.option}>
        <View style={{flex:1}}>
          <Text style={S.optionText}>🚚 Auto przypisane przez administratora</Text>
          <Text style={S.muted}>{vehicleRegistration.trim()?'🚗 '+vehicleRegistration.trim():'⚠️ brak przypisanego auta'}</Text>
          <Text style={S.muted}>{locationTracking?'🟢 nadajnik aktywny w tle':'🔴 nadajnik wyłączony'}</Text>
        </View>
        <TouchableOpacity disabled={locationBusy || !vehicleRegistration.trim()} style={[S.btn,locationTracking&&S.active,(!vehicleRegistration.trim()||locationBusy)&&{opacity:0.45}]} onPress={toggleVehicleTracking}>
          <Text style={S.btnText}>{locationBusy?'…':locationTracking?'WYŁĄCZ':'AKTYWUJ GPS'}</Text>
        </TouchableOpacity>
      </View>
      <Text style={S.helpLine}>Po aktywacji Android poprosi o dokładną lokalizację oraz lokalizację w tle. Wybierz „Zawsze zezwalaj”, jeśli system pokaże taką opcję.</Text>
      <View style={S.option}><View style={{flex:1}}>
        <Text style={S.optionText}>🛠️ Diagnostyka GPS w tle</Text>
        <Text style={S.muted}>Ostatni pomiar lokalny: {locationDiagnostics.lastTaskAt?new Date(locationDiagnostics.lastTaskAt).toLocaleString('pl-PL'):'brak pomiaru zadania w tle'}</Text>
        <Text style={S.muted}>Ostatni zapis do serwera: {locationDiagnostics.lastUploadAt?new Date(locationDiagnostics.lastUploadAt).toLocaleString('pl-PL'):'brak potwierdzonego zapisu'}</Text>
        {locationDiagnostics.lastTaskError&&<Text style={S.muted}>Błąd zadania: {locationDiagnostics.lastTaskError}</Text>}
        {locationDiagnostics.lastUploadError&&<Text style={S.muted}>Błąd wysyłania: {locationDiagnostics.lastUploadError}</Text>}
      </View></View>
      <Text style={S.section}>🏭 Kalibracja stref magazynów</Text>
      <Text style={S.helpLine}>Otwórz pinezkę przyciskiem MAPA. Gdy telefon znajduje się na terenie danego magazynu, wybierz USTAW GPS. Zapisane strefy pojawią się na mapach i posłużą do rozpoznawania początku oraz końca tras.</Text>
      {WAREHOUSES.map(w=><View key={w} style={S.option}>
        <View style={{flex:1}}><Text style={S.optionText}>{w}</Text><Text style={S.muted}>{warehouseGeo[w]?'📍 '+Number(warehouseGeo[w].latitude).toFixed(5)+', '+Number(warehouseGeo[w].longitude).toFixed(5):'brak punktu GPS'}</Text></View>
        <View style={{flexDirection:'row',gap:6}}><TouchableOpacity style={S.btn} onPress={()=>Linking.openURL(WAREHOUSE_MAP_LINKS[w]||'https://maps.google.com')}><Text style={S.btnText}>MAPA</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>calibrateWarehouse(w)}><Text style={S.btnText}>USTAW GPS</Text></TouchableOpacity></View>
      </View>)}

      <Text style={S.section}>🧹 Szybkie czyszczenie grafiku</Text>
      <Text style={S.helpLine}>Możesz usunąć obsadę tylko jednej zmiany w całym tygodniu albo wyczyścić cały tydzień. Godziny i magazyny pozostają bez zmian.</Text>
      <TouchableOpacity style={[S.danger,{marginTop:0}]} onPress={()=>clearWholeWeekShift(1)}><Text style={S.btnText}>WYCZYŚĆ I ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={()=>clearWholeWeekShift(2)}><Text style={S.btnText}>WYCZYŚĆ II ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={clearCurrentWeek}><Text style={S.btnText}>WYCZYŚĆ CAŁY TYDZIEŃ</Text></TouchableOpacity>

      <Text style={S.section}>Rotacja</Text>
      <View style={S.row}>
        {['P','M'].map(k=>
          <TouchableOpacity key={k} style={[S.btn,rotation===k&&S.active]} onPress={()=>changeRotation(k)}>
            <Text style={S.btnText}>Start: {PEOPLE[k].name}</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={S.section}>Domyślny magazyn</Text>
      {WAREHOUSES.map(w=>
        <TouchableOpacity key={w} style={[S.option,warehouse===w&&S.optionActive]} onPress={()=>changeWeekWarehouse(w)}>
          <Text style={S.optionText}>{w}</Text>
          {warehouse===w&&<Text style={S.check}>✓</Text>}
        </TouchableOpacity>
      )}

      <Text style={S.section}>Godziny zmian: {hours} h</Text>
      <View style={S.timeBox}>
        <View style={S.timeRow}>
          <Text style={S.white}>I</Text>
          <TextInput value={weekTimesDraft.s1} onChangeText={v=>setWeekTimesDraft(t=>({...t,s1:v}))} style={S.input} placeholder="06:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={weekTimesDraft.e1} onChangeText={v=>setWeekTimesDraft(t=>({...t,e1:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
        </View>
        <View style={S.timeRow}>
          <Text style={S.white}>II</Text>
          <TextInput value={weekTimesDraft.s2} onChangeText={v=>setWeekTimesDraft(t=>({...t,s2:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={weekTimesDraft.e2} onChangeText={v=>setWeekTimesDraft(t=>({...t,e2:v}))} style={S.input} placeholder="02:00" placeholderTextColor="#777"/>
        </View>
      </View>

      <TouchableOpacity style={S.generateFull} onPress={regenerate}>
        <Text style={S.btnText}>⚡ ZASTOSUJ I PRZELICZ GRAFIK</Text>
      </TouchableOpacity>

      {!guestMode&&!guestModeRef.current&&<>
      <Text style={S.section}>Mój profil</Text>
      <Text style={S.helpLine}>Przypisanie P/M/L jest kontrolowane przez administratora i nie może być zmieniane przez pracownika.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
        {ACTIVE_PERSON_KEYS.map(k=><TouchableOpacity key={k} disabled={CENTRAL_API_ENABLED} style={[S.chip,myPerson===k&&{backgroundColor:personColor(k)},CENTRAL_API_ENABLED&&{opacity:myPerson===k?1:0.45}]} onPress={()=>!CENTRAL_API_ENABLED&&setMyPerson(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}
      </ScrollView>
      </>}

      <Text style={S.section}>⚡ Warunki generatora</Text>
      <Text style={S.helpLine}>Ustaw reguły MUSI, NIE MOŻE, PREFERUJE oraz liczbę zmian dla pracownika.</Text>
      <TouchableOpacity disabled={readOnly} style={[S.generateFull,readOnly&&{opacity:0.45}]} onPress={()=>setConditionModal(true)}><Text style={S.btnText}>⚙️ ZARZĄDZAJ WARUNKAMI ({conditions.length})</Text></TouchableOpacity>

      {CENTRAL_API_ENABLED && cloudRole==='admin' && <>
        <Text style={S.section}>⚙️ Automatyczne generowanie tygodni</Text>
        <Text style={S.helpLine}>Opcja administratora. Po włączeniu aplikacja przygotowuje kolejne 4 tygodnie na podstawie ustawień bieżącego tygodnia. Pracownicy mają tylko podgląd.</Text>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Generuj kolejne tygodnie automatycznie</Text><Text style={S.muted}>{autoGenerateWeeks?'🟢 WŁĄCZONE':'🔴 WYŁĄCZONE'}</Text></View>
          <TouchableOpacity style={[S.btn,autoGenerateWeeks&&S.active]} onPress={()=>setAutoGenerateWeeks(v=>!v)}><Text style={S.btnText}>{autoGenerateWeeks?'WŁĄCZONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Zezwalaj na 24h / dwie zmiany tej samej osoby</Text><Text style={S.muted}>{allow24h?'🟢 DOZWOLONE':'🔴 ZABLOKOWANE'}</Text></View>
          <TouchableOpacity style={[S.btn,allow24h&&S.active]} onPress={()=>setAllow24h(v=>!v)}><Text style={S.btnText}>{allow24h?'DOZWOLONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <Text style={S.section}>🔔 Propozycje zamian {proposals.filter(p=>p.status==='pending').length ? `(${proposals.filter(p=>p.status==='pending').length})` : ''}</Text>
        {proposals.filter(p=>p.status==='pending').slice(0,10).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{PEOPLE[p.fromPerson]?.name || p.fromEmail} ↔ {PEOPLE[p.toPerson]?.name || 'pracownik'}</Text>
          <Text style={S.helpLine}>{formatProposalDay(p.weekKey,p.fromDay)} · zm. {p.fromShift} → {formatProposalDay(p.weekKey,p.toDay)} · zm. {p.toShift}</Text>
          <View style={S.row}><TouchableOpacity style={S.generate} onPress={()=>approveProposal(p)}><Text style={S.btnText}>✅ ZATWIERDŹ</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>rejectProposal(p.id)}><Text style={S.btnText}>❌ ODRZUĆ</Text></TouchableOpacity></View>
        </View>)}
      </>}

      {CENTRAL_API_ENABLED && cloudRole!=='admin' && <>
        <Text style={S.section}>🔄 Moje propozycje zamian</Text>
        {proposals.slice(0,8).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{p.status==='pending'?'🟡 Oczekuje':p.status==='approved'?'🟢 Zatwierdzona':'🔴 Odrzucona'}</Text>
          <Text style={S.helpLine}>{formatProposalDay(p.weekKey,p.fromDay)} · zm. {p.fromShift} ↔ {formatProposalDay(p.weekKey,p.toDay)} · zm. {p.toShift} · {PEOPLE[p.toPerson]?.name || ''}</Text>
        </View>)}
      </>}

      <Text style={S.section}>Kolory pracowników</Text>
      <Text style={S.helpLine}>Wybierz kolor, którym pracownik będzie oznaczany w grafiku, tabeli oraz udostępnianym JPG/PDF.</Text>
      {PERSON_KEYS.map(k => (
        <TouchableOpacity key={k} style={[S.option,{borderLeftColor:personColor(k),borderLeftWidth:6}]} onPress={()=>!readOnly && setColorPerson(k)}>
          <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
            <View style={[S.colorPreview,{backgroundColor:personColor(k)}]} />
            <Text style={S.optionText}>{PEOPLE[k].name}</Text>
          </View>
          <Text style={S.muted}>{personColor(k)}</Text>
        </TouchableOpacity>
      ))}

      {CENTRAL_API_ENABLED && cloudUser && <>
        <Text style={S.section}>Wspólny grafik online</Text>
        <View style={S.option}><Text style={S.optionText}>☁️ Status</Text><Text style={S.muted}>{cloudRole==='admin'?'Administrator':'Tylko odczyt'}</Text></View>
        <TouchableOpacity style={S.option} onPress={cloudLogout}><Text style={S.optionText}>🚪 Wyloguj</Text><Text style={S.muted}>{cloudUser.email}</Text></TouchableOpacity>
      </>}

      <Text style={S.section}>Bezpieczeństwo i dane</Text>
      <TouchableOpacity style={S.option} onPress={()=>{setPinEntry('');setPinModal(true)}}>
        <Text style={S.optionText}>🔐 PIN aplikacji</Text>
        <Text style={S.muted}>{pinEnabled?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={()=>!readOnly && setDark(v=>!v)}>
        <Text style={S.optionText}>🌙 Tryb ciemny</Text>
        <Text style={S.muted}>{dark?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.danger} onPress={resetAll}>
        <Text style={S.btnText}>WYCZYŚĆ DANE APLIKACJI</Text>
      </TouchableOpacity>
    </ScrollView>
  );

  const conditionModalDialog = (
    <Modal visible={conditionModal} transparent animationType="slide" onRequestClose={()=>setConditionModal(false)}>
      <View style={S.overlay}><View style={[S.modal,{maxHeight:'94%'}]}><ScrollView style={{flexShrink:1}} contentContainerStyle={{paddingBottom:12}} nestedScrollEnabled>
        <Text style={S.modalTitle}>Warunki generatora</Text>
        <ScrollView style={{maxHeight:430}}>
          {conditions.map((c,i)=><View key={i} style={S.proposalCard}>
            <Text style={S.optionText}>{c.type==='count'?'🔢 LICZBA':c.type==='must'?'🔴 MUSI':c.type==='forbid'?'⛔ NIE MOŻE':'🟡 PREFERUJE'} · {PEOPLE[c.person]?.name}</Text>
            <Text style={S.helpLine}>{c.type==='count'?`${c.value} zmian`: `${DAYS[c.dayIndex]} · zmiana ${c.shift}`}</Text>
            <TouchableOpacity onPress={()=>setConditions(x=>x.filter((_,j)=>j!==i))}><Text style={S.delete}>Usuń warunek</Text></TouchableOpacity>
          </View>)}
          <Text style={S.section}>Dodaj warunek</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>{ACTIVE_PERSON_KEYS.map(k=><TouchableOpacity key={k} style={[S.chip,conditionPerson===k&&{backgroundColor:personColor(k)}]} onPress={()=>setConditionPerson(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</ScrollView>
          <View style={S.row}>{['count','must','forbid','prefer'].map(t=><TouchableOpacity key={t} style={[S.chip,conditionType===t&&S.active]} onPress={()=>setConditionType(t)}><Text style={S.btnText}>{t==='count'?'Liczba':t==='must'?'Musi':t==='forbid'?'Nie może':'Preferuje'}</Text></TouchableOpacity>)}</View>
          {conditionType==='count' ? <TextInput value={conditionValue} onChangeText={setConditionValue} keyboardType="number-pad" placeholder="Liczba zmian, np. 6" placeholderTextColor="#777" style={S.input}/> : <>
            <Text style={S.section}>Dzień</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>{DAYS.map((d,i)=><TouchableOpacity key={d} style={[S.chip,conditionDay===i&&S.active]} onPress={()=>setConditionDay(i)}><Text style={S.btnText}>{d.slice(0,3)}</Text></TouchableOpacity>)}</ScrollView>
            <Text style={S.section}>Zmiana</Text><View style={S.row}>{[1,2].map(x=><TouchableOpacity key={x} style={[S.btn,conditionShift===x&&S.active]} onPress={()=>setConditionShift(x)}><Text style={S.btnText}>{x}</Text></TouchableOpacity>)}</View>
          </>}
          <TouchableOpacity style={S.generateFull} onPress={()=>{if(conditionType==='count'&&!conditionValue)return; setConditions(x=>[...x,{type:conditionType,person:conditionPerson,dayIndex:conditionDay,shift:conditionShift,value:conditionValue}]);setConditionValue('')}}><Text style={S.btnText}>➕ DODAJ WARUNEK</Text></TouchableOpacity>
        </ScrollView>
        <TouchableOpacity style={S.closeBtn} onPress={()=>setConditionModal(false)}><Text style={S.btnText}>GOTOWE</Text></TouchableOpacity>
      </ScrollView></View></View>
    </Modal>
  );

  const offModalDialog = (
    <Modal visible={!!offModal} transparent animationType="slide" onRequestClose={()=>setOffModal(null)}>
      <View style={S.overlay}><View style={S.modal}>
        <Text style={S.modalTitle}>🏖️ Ustaw wolne</Text>
        <Text style={S.helpLine}>{offModal ? `${DAYS[offModal.dayIndex]} · zmiana ${offModal.shiftIndex+1} · ${offModal.person ? PEOPLE[offModal.person].name : 'wolna'}` : ''}</Text>
        <Text style={S.section}>Co zrobić z tą zmianą?</Text>
        <TouchableOpacity style={[S.option,offMode==='plain'&&S.optionActive]} onPress={()=>setOffMode('plain')}><Text style={S.optionText}>Wolne — bez odrabiania</Text></TouchableOpacity>
        <TouchableOpacity style={[S.option,offMode==='recover'&&S.optionActive]} onPress={()=>setOffMode('recover')}><Text style={S.optionText}>Wolne — generator ma uzupełnić inną zmianą</Text></TouchableOpacity>
        <Text style={S.section}>Zastępstwo</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>{ACTIVE_PERSON_KEYS.map(k=><TouchableOpacity key={k} style={[S.chip,offReplacement===k&&{backgroundColor:personColor(k)}]} onPress={()=>setOffReplacement(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</ScrollView>
        <TouchableOpacity style={[S.generateFull,offSaveBusy&&{opacity:0.45}]} disabled={offSaveBusy} onPress={saveOff}><Text style={S.btnText}>{offSaveBusy?'POTWIERDZANIE…':'ZAPISZ WOLNE'}</Text></TouchableOpacity>
        <TouchableOpacity style={S.closeBtn} onPress={()=>setOffModal(null)}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const swapModalDialog = (
    <Modal visible={swapModalVisible} transparent animationType="slide" onRequestClose={closeSwapProposal}>
      <View style={S.overlay}><View style={[S.modal,{maxHeight:'90%'}]}>
        <Text style={S.modalTitle}>🔄 Zaproponuj zamianę</Text>
        <Text style={S.helpLine}>{swapModal ? `${DAYS[swapModal.dayIndex]} · zmiana ${swapModal.shiftIndex+1}` : ''}</Text>
        <Text style={S.section}>Z kim?</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>{ACTIVE_PERSON_KEYS.filter(k=>k!==swapModal?.person).map(k=><TouchableOpacity key={k} style={[S.chip,swapTarget===k&&{backgroundColor:personColor(k)}]} disabled={swapBusy} onPress={()=>{if(!swapSubmitRef.current)setSwapTarget(k);}}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</ScrollView>
        <Text style={S.section}>Na którą zmianę tej osoby?</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>{DAYS.map((d,i)=><TouchableOpacity key={d} style={[S.chip,swapTargetDay===i&&S.active]} disabled={swapBusy} onPress={()=>{if(!swapSubmitRef.current)setSwapTargetDay(i);}}><Text style={S.btnText}>{d.slice(0,3)}</Text></TouchableOpacity>)}</ScrollView>
        <View style={S.row}>{[1,2].map(x=><TouchableOpacity key={x} style={[S.btn,swapTargetShift===x&&S.active]} disabled={swapBusy} onPress={()=>{if(!swapSubmitRef.current)setSwapTargetShift(x);}}><Text style={S.btnText}>Zmiana {x}</Text></TouchableOpacity>)}</View>
        {!!swapError&&<Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={S.helpLine}>{swapError}</Text>}
        <TouchableOpacity style={[S.generateFull,(swapBusy||!!swapError)&&{opacity:0.45}]} disabled={swapBusy||!!swapError} onPress={submitSwap}><Text style={S.btnText}>{swapBusy?'WYSYŁANIE…':'📨 WYŚLIJ PROPOZYCJĘ'}</Text></TouchableOpacity>
        <TouchableOpacity style={S.closeBtn} disabled={swapBusy} onPress={closeSwapProposal}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const employeeDialog = (
    <Modal visible={!!employeeEditor} transparent animationType="slide" onRequestClose={()=>setEmployeeEditor(null)}>
      <View style={S.overlay}><View style={S.modal}>
        <Text style={S.modalTitle}>{employeeEditor==='new'?'Dodaj pracownika':'Edytuj pracownika'}</Text>
        <Text style={S.section}>Imię i nazwisko</Text>
        <TextInput value={employeeNameDraft} onChangeText={setEmployeeNameDraft} autoCapitalize="words" placeholder="Np. Jan Kowalski" placeholderTextColor="#777" style={S.input} maxLength={60}/>
        <TouchableOpacity style={S.generateFull} onPress={saveEmployee}><Text style={S.btnText}>ZAPISZ</Text></TouchableOpacity>
        <TouchableOpacity style={S.closeBtn} onPress={()=>{setEmployeeEditor(null);setEmployeeNameDraft('');}}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const colorModal = (
    <Modal visible={!!colorPerson} transparent animationType="slide" onRequestClose={()=>setColorPerson(null)}>
      <View style={S.overlay}>
        <View style={[S.modal,{maxHeight:'86%'}]}>
          <Text style={S.modalTitle}>Kolor: {colorPerson ? PEOPLE[colorPerson].name : ''}</Text>
          <Text style={S.helpLine}>Wybierz jeden z kolorów. Zmiana zostanie zapisana automatycznie.</Text>
          <ScrollView contentContainerStyle={S.palette}>
            {COLOR_PALETTE.map(c => (
              <TouchableOpacity key={c} onPress={()=>{if(readOnly)return;setPersonColors(prev=>({...prev,[colorPerson]:c}));setColorPerson(null)}} style={[S.colorSwatch,{backgroundColor:c},colorPerson && personColor(colorPerson)===c&&S.colorSelected]}>
                {colorPerson && personColor(colorPerson)===c ? <Text style={[S.colorCheck,{color:contrastText(c)}]}>✓</Text> : null}
              </TouchableOpacity>
            ))}
          </ScrollView>
          <TouchableOpacity style={S.closeBtn} onPress={()=>setColorPerson(null)}><Text style={S.btnText}>ZAMKNIJ</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const editingShift = edit ? currentWeek[edit.dayIndex]?.shifts?.[edit.shiftIndex] : null;
  const editingShiftWarehouse = editingShift?.warehouse || currentWeek[edit?.dayIndex]?.warehouse || currentWeekWarehouse;
  const editModal = (
    <Modal visible={!!edit} transparent animationType="fade" onRequestClose={()=>setEdit(null)}>
      <View style={S.overlay}>
        <View style={S.modal}>
          <Text style={S.modalTitle}>Edycja zmiany</Text>
          <Text style={S.muted}>{edit ? `${DAYS[edit.dayIndex]} · Zmiana ${edit.shiftIndex+1}` : ''}</Text>

          <Text style={S.section}>Pracownik</Text>
          {ACTIVE_PERSON_KEYS.map(k=>
            <TouchableOpacity
              key={k}
              style={[S.modalOpt,currentWeek[edit?.dayIndex]?.shifts[edit?.shiftIndex]?.person===k&&S.optionActive]}
              disabled={mainWriteBusy}
              onPress={async()=>{if(await updateShift(edit.dayIndex,edit.shiftIndex,{person:k}))setEdit(null);}}
            >
              <Text style={S.optionText}>{PEOPLE[k].name}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={S.modalOpt} onPress={async()=>{if(await removeShift(edit.dayIndex,edit.shiftIndex))setEdit(null);}}>
            <Text style={S.delete}>WOLNA ZMIANA</Text>
          </TouchableOpacity>

          <Text style={S.section}>Magazyn tej zmiany</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
            {WAREHOUSES.map(w=>
              <TouchableOpacity key={w} style={[S.chip,editingShiftWarehouse===w&&S.active]} onPress={()=>updateShift(edit.dayIndex,edit.shiftIndex,{warehouse:w})}>
                <Text style={S.btnText}>{w}</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          <Text style={S.section}>Godziny tej zmiany</Text>
          <View style={S.timeRow}>
            <TextInput value={editShiftTimesDraft.start} onChangeText={value=>setEditShiftTimesDraft(prev=>({...prev,start:value.replace(/[^0-9:]/g,'').slice(0,5)}))} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="07:00" placeholderTextColor="#777" style={[S.input,{flex:1}]}/>
            <Text style={S.sep}>→</Text>
            <TextInput value={editShiftTimesDraft.end} onChangeText={value=>setEditShiftTimesDraft(prev=>({...prev,end:value.replace(/[^0-9:]/g,'').slice(0,5)}))} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="19:00" placeholderTextColor="#777" style={[S.input,{flex:1}]}/>
          </View>
          <TouchableOpacity style={S.generateFull} onPress={saveShiftTimes}>
            <Text style={S.btnText}>ZAPISZ GODZINY TEJ ZMIANY</Text>
          </TouchableOpacity>
          <TouchableOpacity style={S.modalOpt} onPress={resetShiftTimes}>
            <Text style={S.optionText}>Przywróć godziny całego tygodnia</Text>
          </TouchableOpacity>

          <TouchableOpacity style={S.closeBtn} onPress={()=>setEdit(null)}> 
            <Text style={S.btnText}>ZAMKNIJ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const helpModal = (
    <Modal visible={help} transparent animationType="fade" onRequestClose={()=>setHelp(false)}>
      <View style={S.overlay}>
        <View style={S.modal}>
          <Text style={S.modalTitle}>Jak działa Grafik Pracy?</Text>
          <Text style={S.helpLine}>• Grafik ma 7 dni i 2 zmiany dziennie.</Text>
          <Text style={S.helpLine}>• System tygodnia: 8 h, 10 h albo 12 h.</Text>
          <Text style={S.helpLine}>• Stawka: 300 zł przy 10 h i 360 zł przy 12 h.</Text>
          <Text style={S.helpLine}>• Edycja zmiany pozwala niezależnie zmienić osobę, magazyn i godziny.</Text>
          <Text style={S.helpLine}>• Minione dni są automatycznie blokowane przed edycją.</Text>
          <Text style={S.helpLine}>• Pracownik może zaproponować zamianę, ale zmianę zatwierdza administrator.</Text>
          <Text style={S.helpLine}>• Generator może uwzględniać warunki MUSI / NIE MOŻE / PREFERUJE.</Text>
          <Text style={S.helpLine}>• Zablokowane i ręcznie zmienione zmiany są zachowywane przy ponownym generowaniu.</Text>
          <Text style={S.helpLine}>• Dane są zapisywane lokalnie na telefonie.</Text>
          <Text style={S.helpLine}>• Backup JSON służy do przenoszenia grafiku między telefonami.</Text>
          <TouchableOpacity style={S.closeBtn} onPress={()=>setHelp(false)}>
            <Text style={S.btnText}>ROZUMIEM</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const exportTextList = async () => {
    const guard=layerExportState;
    if(!requireConfirmedLayerExport(guard))return;
    try {
      const selectedKeys=sharePerson==='all'?PERSON_KEYS:[sharePerson];
      const personLabel=sharePerson==='all'?'CAŁY GRAFIK':selectedKeys.map(k=>PEOPLE[k].name).join(', ');
      const lines=['GRAFIK PRACY',`${fullDate(weekStart)} - ${fullDate(addDays(weekStart,6))} · ${currentWeekHours} h`,personLabel,''];
      currentWeek.forEach((d,i)=>{
        lines.push(...layerLines(i,'carry'));
        lines.push(`${DAYS[i]} · ${shortDate(addDays(weekStart,i))}`);
        const shifts=sharePerson==='all'
          ? d.shifts.map((s,si)=>({s,si}))
          : d.shifts.map((s,si)=>({s,si})).filter(({s})=>s.person===sharePerson);
        if(sharePerson!=='all' && shifts.length===0) {
          const hasKamag=[0,1,'gap'].some(slot=>layerBadges(exportLayers,i,slot,PEOPLE,sharePerson).some(b=>b.kind==='kamag'));
          if(!hasKamag)lines.push('WOLNE');
        } else {
          shifts.forEach(({s,si})=>{
            const name=s.person?PEOPLE[s.person].name:'WOLNA';
            const wh=s.person?(s.warehouse||d.warehouse||currentWeekWarehouse):'';
            lines.push(`Zmiana ${si+1} (${shiftTime(currentWeekTimes,si+1,s)}): ${name}${wh?' · '+wh:''}`);
          });
        }
        for(const slot of [0,1,'gap'])lines.push(...layerLines(i,slot));
        lines.push('');
      });
      await Share.share({title:'Grafik pracy',message:lines.join('\n')});
    } catch(error) {
      Alert.alert('Błąd','Nie udało się udostępnić grafiku jako tekst.');
    }
  };
  const shareWeeklySummary = async () => {
    if(!requireConfirmedScheduleExport())return;
    const summary = getWeeklySummaryLines();
    if(!summary.length){
      Alert.alert('Podsumowanie tygodnia','W tym tygodniu nie ma obsadzonych zmian.');
      return;
    }
    Alert.alert('Podsumowanie tygodnia','Wybierz formę udostępnienia:',[
      {text:'TEKST DO SKOPIOWANIA',onPress:async()=>{
        if(!requireConfirmedScheduleExport())return;
        try {
          await Share.share({title:'Podsumowanie tygodnia',message:summary.map(item=>item.label).join('\n')});
        } catch(error) {
          Alert.alert('Błąd','Nie udało się udostępnić podsumowania tygodnia.');
        }
      }},
      {text:'OBRAZ JPG',onPress:async()=>{
        if(!requireConfirmedScheduleExport())return;
        try {
          if (!summaryExportRef.current) {
            Alert.alert('Błąd','Nie udało się przygotować obrazu podsumowania.');
            return;
          }
          const uri = await captureRef(summaryExportRef, {format:'jpg',quality:0.95,result:'tmpfile',width:Math.min(Dimensions.get('window').width * 3, 1440)});
          if(!requireConfirmedScheduleExport())return;
          await shareFile(uri,'image/jpeg','Podsumowanie tygodnia JPG',requireConfirmedScheduleExport);
        } catch(error) {
          console.log(error);
          Alert.alert('Błąd','Nie udało się przygotować podsumowania JPG.');
        }
      }},
      {text:'ANULUJ',style:'cancel'}
    ]);
  };

  useEffect(() => {
    if (!weeklySummaryAutoSharePending || !exportModal || !ready) return;
    const reportWeekKey = iso(weekStart);
    if (!Object.prototype.hasOwnProperty.call(weeks, reportWeekKey)) {
      if (!cloudReady) return;
      const missingTimer = setTimeout(() => {
        Alert.alert('Podsumowanie tygodnia','Nie znaleziono zapisanego grafiku dla tego tygodnia. Otwórz aplikację ponownie po synchronizacji danych.');
        setWeeklySummaryAutoSharePending(false);
        setExportModal(false);
      }, 10000);
      return () => clearTimeout(missingTimer);
    }

    const timer = setTimeout(async () => {
      if (weeklySummaryAutoShareStartedRef.current) return;
      weeklySummaryAutoShareStartedRef.current = true;
      try {
        if(!requireConfirmedScheduleExport())return;
        const summary = getWeeklySummaryLines();
        if (!summary.length) {
          Alert.alert('Podsumowanie tygodnia','W tym tygodniu nie ma obsadzonych zmian.');
          return;
        }
        if (!summaryExportRef.current) throw new Error('Brak widoku podsumowania do zapisania.');
        const uri = await captureRef(summaryExportRef, {
          format: 'jpg',
          quality: 0.95,
          result: 'tmpfile',
          width: Math.min(Dimensions.get('window').width * 3, 1440)
        });
        if(!requireConfirmedScheduleExport())return;
        const summaryFileName = `Podsumowanie_tygodnia_${shortDate(weekStart)}-${shortDate(addDays(weekStart,6))}_${Date.now()}.jpg`;
        const saved = await saveFileToDevice(uri,'image/jpeg',summaryFileName,{silent:true,authorize:requireConfirmedScheduleExport});
        if(!requireConfirmedScheduleExport())return;
        if (reportGroupLink.trim()) {
          try {
            await Linking.openURL(reportGroupLink.trim());
            Alert.alert('Podsumowanie gotowe',saved
              ? 'JPG zapisano na urządzeniu. Otworzyłem docelową grupę WhatsApp. Dodaj zapisany obraz z folderu wybranego przy zapisie.'
              : 'Otworzyłem docelową grupę WhatsApp, ale zapis JPG się nie powiódł. Wróć do aplikacji i spróbuj zapisać obraz ponownie.');
          } catch(openError) {
            console.log('Nie udało się otworzyć docelowej grupy WhatsApp:',openError);
            await shareFile(uri,'image/jpeg','Podsumowanie tygodnia JPG',requireConfirmedScheduleExport);
            Alert.alert('WhatsApp','Nie udało się otworzyć zapisanej grupy. Obraz jest gotowy do udostępnienia.');
          }
        } else {
          await shareFile(uri,'image/jpeg','Podsumowanie tygodnia JPG',requireConfirmedScheduleExport);
          Alert.alert('Grupa WhatsApp','Nie ustawiono linku do docelowej grupy. Wklej link w ustawieniach, aby kolejne powiadomienie otwierało grupę bezpośrednio.');
        }
      } catch (error) {
        console.log('Nie udało się automatycznie przygotować JPG podsumowania:', error);
        Alert.alert('Błąd','Nie udało się przygotować obrazu podsumowania tygodnia.');
      } finally {
        weeklySummaryAutoShareStartedRef.current = false;
        setWeeklySummaryAutoSharePending(false);
        setExportModal(false);
      }
    }, 1000);
    return () => clearTimeout(timer);
  },[weeklySummaryAutoSharePending,exportModal,ready,weekStart,weeks,cloudReady]);

  const templatePreviewThemes = {
    classic:{background:'#e2e8f0',border:'#94a3b8',accent:'#334155',card:'#4f8cff',second:'#94a3b8',text:'#172033',muted:'#475569',radius:12,borderWidth:2,titleSize:16,letterSpacing:0},
    dark:{background:'#071521',border:'#0e7490',accent:'#22d3ee',card:'#0e7490',second:'#155e75',text:'#e2e8f0',muted:'#a5f3fc',radius:8,borderWidth:2,titleSize:16,letterSpacing:1},
    colorful:{background:'#fff7ed',border:'#f97316',accent:'#c2410c',card:'#f97316',second:'#7c3aed',text:'#7c2d12',muted:'#9a3412',radius:7,borderWidth:2,titleSize:20,letterSpacing:0.5},
    compact:{background:'#111827',border:'#475569',accent:'#94a3b8',card:'#334155',second:'#1f2937',text:'#f8fafc',muted:'#cbd5e1',radius:5,borderWidth:1,titleSize:13,letterSpacing:0},
    swiss:{background:'#f8fafc',border:'#111827',accent:'#ef4444',card:'#111827',second:'#374151',text:'#111827',muted:'#475569',radius:0,borderWidth:3,titleSize:19,letterSpacing:1.5},
    matrix:{background:'#020617',border:'#22c55e',accent:'#4ade80',card:'#052e16',second:'#14532d',text:'#dcfce7',muted:'#86efac',radius:2,borderWidth:2,titleSize:15,letterSpacing:1},
    planner:{background:'#fefce8',border:'#ca8a04',accent:'#92400e',card:'#facc15',second:'#fde68a',text:'#713f12',muted:'#92400e',radius:4,borderWidth:1,titleSize:17,letterSpacing:0.3},
    neon:{background:'#06111f',border:'#22d3ee',accent:'#67e8f9',card:'#0e7490',second:'#164e63',text:'#e0fbff',muted:'#a5f3fc',radius:8,borderWidth:2,titleSize:17,letterSpacing:1.2},
    pastel:{background:'#fff7fb',border:'#e9a8d1',accent:'#be6a9c',card:'#d98ab8',second:'#c4b5fd',text:'#56334c',muted:'#8b5b79',radius:20,borderWidth:1,titleSize:18,letterSpacing:0.2},
    outline:{background:'#ffffff',border:'#111827',accent:'#111827',card:'#ffffff',second:'#f3f4f6',text:'#111827',muted:'#374151',radius:2,borderWidth:3,titleSize:18,letterSpacing:1},
    industrial:{background:'#202833',border:'#94a3b8',accent:'#cbd5e1',card:'#475569',second:'#334155',text:'#f1f5f9',muted:'#cbd5e1',radius:4,borderWidth:2,titleSize:17,letterSpacing:1},
    pop:{background:'#fff21a',border:'#111111',accent:'#111111',card:'#ff6b35',second:'#38bdf8',text:'#111111',muted:'#292524',radius:3,borderWidth:3,titleSize:20,letterSpacing:0.8},
    mint:{background:'#d9fff3',border:'#0f766e',accent:'#0f766e',card:'#0f9f8f',second:'#5eead4',text:'#134e4a',muted:'#0f766e',radius:16,borderWidth:2,titleSize:18,letterSpacing:0.4},
    simple:{background:'#e2e8f0',border:'#94a3b8',accent:'#334155',card:'#64748b',second:'#cbd5e1',text:'#172033',muted:'#475569',radius:8,borderWidth:1,titleSize:16,letterSpacing:0},
    timeline:{background:'#101827',border:'#38bdf8',accent:'#7dd3fc',card:'#1e293b',second:'#334155',text:'#f1f5f9',muted:'#cbd5e1',radius:4,borderWidth:1,titleSize:17,letterSpacing:0.4},
    magazine:{background:'#fffdf7',border:'#d6c6a5',accent:'#9a6b36',card:'#f5efe2',second:'#e9dfcb',text:'#3f3528',muted:'#75634c',radius:2,borderWidth:1,titleSize:20,letterSpacing:1},
    calendar:{background:'#f8fafc',border:'#94a3b8',accent:'#2563eb',card:'#dbeafe',second:'#e0e7ff',text:'#172033',muted:'#475569',radius:10,borderWidth:1,titleSize:17,letterSpacing:0},
    modern:{background:'#f8fafc',border:'#8b5cf6',accent:'#4f46e5',card:'#4f46e5',second:'#8b5cf6',text:'#312e81',muted:'#64748b',radius:9,borderWidth:2,titleSize:19,letterSpacing:0.5},
    bento:{background:'#0f172a',border:'#38bdf8',accent:'#7dd3fc',card:'#1e293b',second:'#164e63',text:'#e0f2fe',muted:'#bae6fd',radius:18,borderWidth:2,titleSize:20,letterSpacing:1},
    ticket:{background:'#fff7ed',border:'#ea580c',accent:'#c2410c',card:'#ffedd5',second:'#fed7aa',text:'#7c2d12',muted:'#9a3412',radius:4,borderWidth:1,titleSize:18,letterSpacing:0.8}
  };
  const templateDialogView = (
    <Modal visible={templateDialog} transparent animationType="slide" onRequestClose={()=>setTemplateDialog(false)}>
      <View style={[S.overlay,{paddingTop:Platform.OS==='android'?24:14,paddingBottom:Platform.OS==='android'?36:18}]}>
        <View style={[S.modal,{maxHeight:'92%',width:'100%',padding:16}]}>
          <ScrollView style={{flexShrink:1}} contentContainerStyle={{paddingBottom:12}} showsVerticalScrollIndicator nestedScrollEnabled>
            <Text style={S.modalTitle}>Szablony wyglądu grafiku</Text>
            <Text style={S.helpLine}>Wybierz osobny szablon dla każdego widoku. Zmiany zatwierdzisz dopiero po obejrzeniu podglądu.</Text>
            <View style={S.row}>{['table','list','cards','summary'].map(mode=><TouchableOpacity key={mode} style={[S.btn,{flexGrow:1,flexBasis:'22%',paddingHorizontal:8,minHeight:58},templateMode===mode&&S.active]} onPress={()=>setTemplateMode(mode)}><Text style={S.btnText}>{mode==='table'?'Tabela':mode==='list'?'Lista':mode==='cards'?'Karty':'Podsumowanie'}</Text></TouchableOpacity>)}</View>
            <Text style={S.section}>Dostępne szablony</Text>
            <View style={S.row}>{VIEW_TEMPLATE_OPTIONS[templateMode].map(option=><TouchableOpacity key={option.id} style={[S.chip,templateDraft[templateMode]===option.id&&S.active]} onPress={()=>setTemplateDraft(prev=>({...prev,[templateMode]:option.id}))}><Text style={S.btnText}>{option.label}</Text></TouchableOpacity>)}</View>
            <Text style={S.section}>Podgląd wybranego stylu</Text>
            <View style={{backgroundColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).background,borderColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).border,borderWidth:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).borderWidth,borderRadius:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).radius,padding:14}}>
              <Text style={{fontSize:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).titleSize,fontWeight:'900',letterSpacing:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).letterSpacing,color:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text,marginBottom:10}}>
                {templateMode==='table'?'GRAFIK PRACY  /  PONIEDZIAŁEK':templateMode==='list'?'PONIEDZIAŁEK  ·  07.12':templateMode==='summary'?'PODSUMOWANIE TYGODNIA':'PONIEDZIAŁEK  /  07.12'}
              </Text>
              <View style={{height:4,backgroundColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).accent,width:templateDraft[templateMode]==='swiss'||templateDraft[templateMode]==='pop'?'100%':'42%',marginBottom:10,borderRadius:2}}/>
              {templateMode==='summary' ? (
                <View style={{flexDirection:'row',gap:7}}>
                  {[['6','ZMIAN'],['60 h','GODZIN'],['1 800 zł','WYPŁATA']].map(([value,label],i)=><View key={label} style={{flex:1,padding:10,borderRadius:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).radius,backgroundColor:i===1?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).second:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).card,borderWidth:templateDraft[templateMode]==='outline'?2:0,borderColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).accent}}><Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:15,textAlign:'center'}}>{value}</Text><Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).muted:'#fff',fontSize:9,fontWeight:'800',textAlign:'center',marginTop:4}}>{label}</Text></View>)}
                </View>
              ) : templateMode==='list' ? (
                <View style={{padding:12,borderRadius:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).radius,backgroundColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).card,borderWidth:templateDraft[templateMode]==='outline'?2:0,borderColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).accent,borderLeftWidth:templateDraft[templateMode]==='industrial'?6:templateDraft[templateMode]==='neon'?4:0}}>
                  <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:14}}>06:00–16:00  ·  I ZMIANA</Text>
                  <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:16,marginTop:5}}>Paweł Błoński</Text>
                  <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).muted:'#fff',fontSize:10,marginTop:4}}>PNT B  ·  10 godzin</Text>
                </View>
              ) : (
                <View style={{flexDirection:'row',gap:8}}>
                  <View style={{flex:1,backgroundColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).card,padding:12,borderRadius:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).radius,borderWidth:templateDraft[templateMode]==='outline'?2:0,borderColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).accent}}>
                    <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:13}}>I ZMIANA</Text>
                    <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:15,marginTop:5}}>Paweł Błoński</Text>
                    <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).muted:'#fff',fontSize:9,marginTop:3}}>06:00–16:00</Text>
                  </View>
                  <View style={{flex:1,backgroundColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).second,padding:12,borderRadius:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).radius,borderWidth:templateDraft[templateMode]==='outline'?2:0,borderColor:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).accent}}>
                    <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:13}}>II ZMIANA</Text>
                    <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).text:'#fff',fontWeight:'900',fontSize:15,marginTop:5}}>Mateusz Liber</Text>
                    <Text style={{color:['outline','pastel','pop','mint','planner','colorful','magazine','calendar','ticket'].includes(templateDraft[templateMode])?(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).muted:'#fff',fontSize:9,marginTop:3}}>16:00–02:00</Text>
                  </View>
                </View>
              )}
              <Text style={{color:(templatePreviewThemes[templateDraft[templateMode]]||templatePreviewThemes.classic).muted,fontSize:10,fontWeight:'800',marginTop:10}}>PNT B  ·  PODGLĄD WYBRANEGO MOTYWU</Text>
            </View>
            <Text style={S.helpLine}>Wybrany styl zostanie zastosowany tylko do aktualnie wybranego widoku. Możesz ustawić inny wygląd dla tabeli, listy, kart i podsumowania.</Text>
          </ScrollView>
          <View style={[S.row,{marginBottom:0,marginTop:8,paddingBottom:Platform.OS==='android'?18:4}]}>
            <TouchableOpacity style={[S.generate,{flex:1,minHeight:50}]} onPress={()=>{setViewTemplates({table:templateDraft.table,list:templateDraft.list,cards:templateDraft.cards});setSummaryTemplate(templateDraft.summary||'classic');setTemplateDialog(false);}}><Text style={S.btnText}>ZASTOSUJ SZABLONY</Text></TouchableOpacity>
            <TouchableOpacity style={[S.btn,{flex:1,minHeight:50}]} onPress={()=>setTemplateDialog(false)}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const exportModalDialog = (
    <Modal visible={exportModal} transparent animationType="slide" onRequestClose={()=>setExportModal(false)}>
      <View style={S.overlay}><View style={[S.modal,{maxHeight:'94%'}]}><ScrollView style={{flexShrink:1}} contentContainerStyle={{paddingBottom:12}} nestedScrollEnabled>
        {!checkScheduleExport()? <>
          <Text style={S.modalTitle}>Grafik niepotwierdzony</Text>
          <Text testID="schedule-export-blocked" accessibilityRole="alert" style={S.helpLine}>{exportWarningMessage}</Text>
        </>:<>
        <Text style={S.modalTitle}>Udostępnij gotowy grafik</Text>
        <Text style={S.helpLine}>Cały grafik jest domyślną opcją. Możesz też udostępnić tylko jedną osobę.</Text>
        <Text style={S.section}>Zakres</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>
          <TouchableOpacity style={[S.chip,sharePerson==='all'&&S.active]} onPress={()=>setSharePerson('all')}><Text style={S.btnText}>👥 Cały grafik</Text></TouchableOpacity>
          {PERSON_KEYS.map(k=><TouchableOpacity key={k} style={[S.chip,sharePerson===k&&{backgroundColor:personColor(k)}]} onPress={()=>setSharePerson(k)}><Text style={S.btnText}>👤 {PEOPLE[k].name}</Text></TouchableOpacity>)}
        </ScrollView>
        {!personalWeeklyExportAvailable&&<>
        <Text style={S.section}>Forma</Text>
        <View style={S.row}><TouchableOpacity style={[S.btn,shareFormat==='table'&&S.active]} onPress={()=>setShareFormat('table')}><Text style={S.btnText}>📊 Tabela</Text></TouchableOpacity><TouchableOpacity style={[S.btn,shareFormat==='list'&&S.active]} onPress={()=>setShareFormat('list')}><Text style={S.btnText}>📋 Lista</Text></TouchableOpacity></View>
        </>}
        {!layerReady&&<Text accessibilityRole="alert" style={S.helpLine}>Oczekiwanie na potwierdzenie widocznych oznaczeń. Nie można jeszcze eksportować grafiku.</Text>}
        {personalWeeklyExportAvailable?<>
          <Text style={S.helpLine}>Osobisty arkusz tygodnia: pełne godziny zmian, czytelne oznaczenia KAMAG i zapis lub udostępnienie JPG/PDF po ponownym potwierdzeniu zakresu.</Text>
          <TouchableOpacity accessibilityRole="button" disabled={!rangeEligible||!layerReady} style={[S.generateFull,(!rangeEligible||!layerReady)&&{opacity:0.45}]} onPress={openPersonalWeeklyExport}><Text style={S.btnText}>OTWÓRZ OSOBISTY ARKUSZ JPG / PDF</Text></TouchableOpacity>
          <TouchableOpacity style={S.btn} onPress={exportTextList}><Text style={S.btnText}>📝 TEKST</Text></TouchableOpacity>
        </>:<>
          <ScrollView style={{maxHeight:400}} contentContainerStyle={{paddingBottom:4}} nestedScrollEnabled>
            {shareFormat==='table'?compactTable(true,sharePerson):listExport(true,sharePerson)}
          </ScrollView>
          <View style={S.row}><TouchableOpacity style={S.generate} onPress={()=>exportJpg(false)}><Text style={S.btnText}>🖼️ JPG</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>exportPdf(false)}><Text style={S.btnText}>📄 PDF</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={exportTextList}><Text style={S.btnText}>📝 TEKST</Text></TouchableOpacity></View>
          <TouchableOpacity style={[S.generateFull,{marginTop:8}]} onPress={()=>exportJpg(true)}><Text style={S.btnText}>💾 ZAPISZ JPG NA URZĄDZENIU</Text></TouchableOpacity>
          <TouchableOpacity style={[S.generateFull,{marginTop:8}]} onPress={()=>exportPdf(true)}><Text style={S.btnText}>💾 ZAPISZ PDF NA URZĄDZENIU</Text></TouchableOpacity>
        </>}
        <Text style={S.helpLine}>Przy pierwszym zapisie wybierz folder, np. Pobrane. Aplikacja zapamięta wybór na kolejne eksporty.</Text>
        <TouchableOpacity style={[S.generateFull,{marginTop:0,marginBottom:12,minHeight:52,justifyContent:'center'}]} onPress={shareWeeklySummary}><Text style={S.btnText}>📋 UDOSTĘPNIJ PODSUMOWANIE TYGODNIA</Text></TouchableOpacity>
        </>}
        <TouchableOpacity style={S.closeBtn} onPress={()=>setExportModal(false)}><Text style={S.btnText}>ZAMKNIJ</Text></TouchableOpacity>
      </ScrollView></View></View>
    </Modal>
  );

  const weekSetupDialog = (
    <Modal
      visible={!!weekSetup}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (weekSetup) {
          const date = weekSetup instanceof Date ? weekSetup : new Date(weekSetup?.weekStart || weekSetup);
          if (!Number.isNaN(date.getTime())) setDismissedWeekSetupKey(iso(date));
        }
        setWeekSetup(null);
      }}
    >
      <View style={S.overlay}>
        <View style={[S.modal,{maxHeight:'88%'}]}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom:8}}>
            <Text style={S.modalTitle}>Konfiguracja tygodnia</Text>
            <Text style={S.helpLine}>
              {weekSetup ? fullDate(weekSetup instanceof Date ? weekSetup : new Date(weekSetup?.weekStart || weekSetup)) : ''}
              {' '}· Ustaw parametry nowego tygodnia.
            </Text>
            <Text style={S.section}>Długość zmian</Text>
            <View style={S.row}>
              {[8,10,12].map(value => (
                <TouchableOpacity key={value} style={[S.btn,{flex:1},weekSetupHours===value&&S.active]} onPress={()=>setWeekSetupHours(value)}>
                  <Text style={S.btnText}>{value} godzin</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={S.section}>Początkowa rotacja</Text>
            <View style={S.row}>
              {[['P','Paweł'],['M','Mateusz']].map(([value,label]) => (
                <TouchableOpacity key={value} style={[S.btn,{flex:1},weekSetupRotation===value&&S.active]} onPress={()=>setWeekSetupRotation(value)}>
                  <Text style={S.btnText}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={S.section}>Magazyn</Text>
            <View style={S.row}>
              {WAREHOUSES.map(value => (
                <TouchableOpacity key={value} style={[S.chip,weekSetupWarehouse===value&&S.active]} onPress={()=>setWeekSetupWarehouse(value)}>
                  <Text style={S.btnText}>{value}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
          <TouchableOpacity style={S.closeBtn} onPress={confirmWeekSetup}>
            <Text style={S.btnText}>UTWÓRZ TYDZIEŃ</Text>
          </TouchableOpacity>
          <TouchableOpacity style={S.btn} onPress={()=>{
            if (weekSetup) {
              const date = weekSetup instanceof Date ? weekSetup : new Date(weekSetup?.weekStart || weekSetup);
              if (!Number.isNaN(date.getTime())) setDismissedWeekSetupKey(iso(date));
            }
            setWeekSetup(null);
          }}>
            <Text style={S.btnText}>ANULUJ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const recoveryLedgerDialog = (
    <Modal
      visible={!!recoveryCorrection}
      transparent
      animationType="fade"
      onRequestClose={() => setRecoveryCorrection(null)}
    >
      <View style={S.overlay}>
        <View style={[S.modal,{maxWidth:460}]}>
          <Text style={S.modalTitle}>Korekta salda</Text>
          <Text style={S.helpLine}>
            {recoveryCorrection ? (PEOPLE[recoveryCorrection]?.name || recoveryCorrection) : ''}
          </Text>
          <Text style={S.fieldLabel}>Zmiana salda (np. 1 lub -1)</Text>
          <TextInput
            value={recoveryCorrectionValue}
            onChangeText={setRecoveryCorrectionValue}
            keyboardType="numbers-and-punctuation"
            placeholder="1"
            placeholderTextColor="#777"
            style={S.input}
          />
          <Text style={S.fieldLabel}>Powód korekty</Text>
          <TextInput
            value={recoveryCorrectionReason}
            onChangeText={setRecoveryCorrectionReason}
            placeholder="Wpisz powód"
            placeholderTextColor="#777"
            style={S.input}
          />
          <TouchableOpacity
            style={S.generateFull}
            onPress={() => {
              const amount = Number(String(recoveryCorrectionValue).replace(',', '.'));
              if (!Number.isFinite(amount) || amount === 0) {
                Alert.alert('Nieprawidłowa wartość', 'Podaj liczbę różną od zera.');
                return;
              }
              if (!String(recoveryCorrectionReason || '').trim()) {
                Alert.alert('Brak powodu', 'Wpisz powód korekty, aby zachować go w historii.');
                return;
              }
              adjustRecoveryBalance(recoveryCorrection, amount, recoveryCorrectionReason.trim());
              setRecoveryCorrection(null);
              setRecoveryCorrectionValue('1');
              setRecoveryCorrectionReason('');
            }}
          >
            <Text style={S.btnText}>ZAPISZ KOREKTĘ</Text>
          </TouchableOpacity>
          <TouchableOpacity style={S.closeBtn} onPress={() => setRecoveryCorrection(null)}>
            <Text style={S.btnText}>ANULUJ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const reportAlarmDialog = (
    <Modal visible={reportAlarm} transparent={false} animationType="fade" onRequestClose={()=>{}}>
      <View style={{flex:1,backgroundColor:'#0b0f17',padding:28,justifyContent:'center',alignItems:'center'}}>
        <Text style={{fontSize:72,marginBottom:18}}>🚨</Text>
        <Text style={{color:'#fff',fontSize:30,fontWeight:'900',textAlign:'center'}}>RAPORT GODZINOWY</Text>
        <Text style={{color:'#cbd5e1',fontSize:18,textAlign:'center',marginTop:14}}>Za 20 minut pełna godzina.</Text>
        <Text style={{color:'#94a3b8',fontSize:15,textAlign:'center',marginTop:8}}>Przygotuj raport dla grupy WhatsApp.</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Wyłącz alarm i otwórz raport"
          style={{marginTop:42,width:'100%',maxWidth:420,minHeight:72,borderRadius:20,backgroundColor:'#ef4444',justifyContent:'center',alignItems:'center'}}
          onPress={()=>{
            setReportAlarm(false);
            applyReportContinuity(reportStatusRef.current);
            setReportModal(true);
          }}>
          <Text style={{color:'#fff',fontSize:21,fontWeight:'900'}}>🔕 WYŁĄCZ ALARM</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );

  const reportModalDialog = (
    <Modal visible={reportModal} transparent animationType="slide" onRequestClose={()=>setReportModal(false)}>
      <View style={S.reportOverlay}>
        <View style={S.reportSheet}>
          <View style={S.sheetHandle}/>
          <View style={S.sheetHeader}>
            <View style={{flex:1}}>
              <Text style={S.modalTitle}>📋 Raport godzinowy</Text>
              <Text style={S.sheetSub}>Szybki wybór → gotowy tekst → WhatsApp</Text>
            </View>
            <TouchableOpacity style={S.sheetClose} onPress={()=>setReportModal(false)}><Text style={S.sheetCloseText}>✕</Text></TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom:18}}>
            <Text style={S.section}>1. Status</Text>
            <View style={S.statusGrid}>
              {['Zaczynam pracę, jestem na miejscu','Czekam na załadunek','Czekam na rozładunek','W drodze','Czekam na przydzielenie rampy','Koniec zmiany'].map(status => (
                <TouchableOpacity key={status} style={[S.statusTile,reportStatus===status&&S.statusTileActive]} onPress={()=>{setReportStatus(status);applyReportContinuity(status)}}>
                  <Text style={[S.statusTileText,reportStatus===status&&S.statusTileTextActive]}>{status}</Text>
                  {reportStatus===status&&<Text style={S.statusCheck}>✓</Text>}
                </TouchableOpacity>
              ))}
            </View>
            {reportStatus==='W drodze' ? <>
              <Text style={S.section}>2. Trasa</Text>
              <Text style={S.fieldLabel}>Z</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chipRow}>{WAREHOUSES.map(w=><TouchableOpacity key={'from'+w} style={[S.chip,reportFromWarehouse===w&&S.active]} onPress={()=>setReportFromWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
              <Text style={S.fieldLabel}>Do</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chipRow}>{WAREHOUSES.map(w=><TouchableOpacity key={'to'+w} style={[S.chip,reportToWarehouse===w&&S.active]} onPress={()=>setReportToWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
              <View style={S.row}><TouchableOpacity style={[S.chip,reportLoaded==='załadowany'&&S.active]} onPress={()=>setReportLoaded('załadowany')}><Text style={S.btnText}>Załadowany</Text></TouchableOpacity><TouchableOpacity style={[S.chip,reportLoaded==='na pusto'&&S.active]} onPress={()=>setReportLoaded('na pusto')}><Text style={S.btnText}>Na pusto</Text></TouchableOpacity></View>
            </> : <>
              <Text style={S.section}>2. Magazyn</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chipRow}>{WAREHOUSES.map(w=><TouchableOpacity key={w} style={[S.chip,reportWarehouse===w&&S.active]} onPress={()=>setReportWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
              {reportStatus!=='Zaczynam pracę, jestem na miejscu' && reportStatus!=='Koniec zmiany' && <>
                <Text style={S.section}>3. Szczegóły</Text>
                <Text style={S.fieldLabel}>Rampa</Text>
                <TextInput value={reportRamp} onChangeText={setReportRamp} placeholder="np. R39" placeholderTextColor="#777" style={S.reportInput}/>
                <Text style={S.fieldLabel}>Czas trwania</Text>
                <View style={S.durationGrid}>{['5 min','10 min','15 min','20 min','30 min','45 min','1 h'].map(v=><TouchableOpacity key={v} style={[S.durationTile,reportDuration===v&&S.active]} onPress={()=>setReportDuration(v)}><Text style={S.btnText}>{v}</Text></TouchableOpacity>)}</View>
                {getLastReportForStatus(reportStatus) && parseReportDurationMinutes(reportDuration) > 0 && <Text style={S.continuityHint}>🔄 Kontynuacja poprzedniego raportu: czas jest automatycznie naliczany od ostatniego wysłania.</Text>}
              </>}
            </>}
            <Text style={S.section}>Gotowy tekst</Text>
            <View style={S.reportPreview}><Text style={S.reportPreviewText}>{reportText() || 'Ustaw numer rejestracyjny w Ustawieniach.'}</Text></View>
          </ScrollView>
          <View style={S.reportFooter}>
            <TouchableOpacity style={S.generateFull} disabled={reportBusy} onPress={openWhatsAppReport}><Text style={S.btnText}>{reportBusy?'OTWIERANIE…':'📱 KOPIUJ I OTWÓRZ WHATSAPP'}</Text></TouchableOpacity>
            <TouchableOpacity style={S.sheetCancel} onPress={()=>setReportModal(false)}><Text style={S.sheetCancelText}>ZAMKNIJ</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const pinDialog = (
    <Modal visible={pinModal} transparent animationType="fade" onRequestClose={()=>setPinModal(false)}>
      <View style={S.overlay}>
        <View style={S.modal}>
          <Text style={S.modalTitle}>PIN aplikacji</Text>
          <Text style={S.helpLine}>Wpisz 4 cyfry. Zaznaczenie wyłączone wyłączy PIN.</Text>
          <TextInput
            value={pinEntry}
            onChangeText={v=>setPinEntry(v.replace(/\D/g,'').slice(0,4))}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={4}
            style={S.pinInput}
            placeholder="••••"
            placeholderTextColor="#666"
          />
          <View style={S.row}>
            <TouchableOpacity style={[S.btn,pinEnabled&&S.active]} onPress={()=>setPinEnabled(true)}>
              <Text style={S.btnText}>Włącz PIN</Text>
            </TouchableOpacity>
            <TouchableOpacity style={S.btn} onPress={()=>{setPinEnabled(false);setPinEntry('')}}>
              <Text style={S.btnText}>Wyłącz PIN</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={S.closeBtn} onPress={savePin}>
            <Text style={S.btnText}>ZAPISZ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const backupDialog = (
    <Modal visible={backupModal} transparent animationType="slide" onRequestClose={()=>setBackupModal(false)}>
      <View style={S.overlay}>
        <View style={[S.modal,{maxHeight:'94%'}]}>
          <Text style={S.modalTitle}>Backup JSON</Text>
          <Text style={S.helpLine}>Możesz skopiować ten tekst i zachować go jako kopię grafiku.</Text>
          <TextInput
            value={backupText}
            onChangeText={setBackupText}
            multiline
            style={S.backupInput}
            textAlignVertical="top"
          />
          <View style={S.row}>
            <TouchableOpacity style={S.generate} onPress={shareBackup}>
              <Text style={S.btnText}>📤 UDOSTĘPNIJ</Text>
            </TouchableOpacity>
            <TouchableOpacity style={S.btn} onPress={restoreBackup}>
              <Text style={S.btnText}>PRZYWRÓĆ</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={S.closeBtn} onPress={()=>setBackupModal(false)}>
            <Text style={S.btnText}>ZAMKNIJ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  if (CENTRAL_API_ENABLED && (!cloudUser || !cloudReady) && !guestMode) {
    return (
      <ImageBackground source={require('./icon-512.png')} resizeMode="cover" style={S.background}>
        <View style={S.scrim}><SafeAreaView style={S.container}>
        <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='web'?undefined:'padding'}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1,justifyContent:'center',padding:20}}>
          <View testID="login-card" style={S.loginCard}>
            <Text style={S.modalTitle}>GRAFIK PRACY ☁️</Text>
            <AppUpdateBanner update={appUpdate} onDismiss={()=>setAppUpdate(null)}/>
            <Text style={S.helpLine}>Zaloguj się, aby korzystać ze wspólnego grafiku.</Text>
            <TextInput accessibilityLabel="E-mail" value={authEmail} onChangeText={setAuthEmail} autoCapitalize="none" keyboardType="email-address" placeholder="E-mail" placeholderTextColor="#777" style={S.input}/>
            <TextInput accessibilityLabel="Hasło" value={authPassword} onChangeText={setAuthPassword} secureTextEntry placeholder="Hasło" placeholderTextColor="#777" style={[S.input,{marginTop:8}]}/>
            <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{checked:rememberLogin}} accessibilityLabel="Zapamiętaj mnie na tym urządzeniu" style={S.rememberRow} onPress={()=>setRememberLogin(v=>!v)}>
              <View style={[S.rememberBox,rememberLogin&&S.rememberBoxActive]}>{rememberLogin&&<Text style={S.rememberCheck}>✓</Text>}</View>
              <Text style={S.optionText}>Zapamiętaj mnie na tym urządzeniu</Text>
            </TouchableOpacity>
            {!!cloudError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[S.helpLine,{color:'#ff8a8a',marginTop:8}]}>{cloudError}</Text>}
            {!!localStorageError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[S.helpLine,{color:'#ff8a8a',marginTop:8}]}>{localStorageError}</Text>}
            <TouchableOpacity style={S.closeBtn} disabled={!cloudReady||authBusy||rangeLogoutPending} accessibilityState={{disabled:!cloudReady||authBusy||rangeLogoutPending}} onPress={cloudLogin}><Text style={S.btnText}>{authBusy?'LOGOWANIE…':'ZALOGUJ SIĘ'}</Text></TouchableOpacity>
            <TouchableOpacity style={[S.btn,{marginTop:8}]} disabled={!cloudReady||authBusy||rangeLogoutPending} accessibilityState={{disabled:!cloudReady||authBusy||rangeLogoutPending}} onPress={cloudRegister}><Text style={S.btnText}>UTWÓRZ KONTO PRACOWNIKA</Text></TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" disabled={!cloudReady||authBusy||rangeLogoutPending} accessibilityState={{disabled:!cloudReady||authBusy||rangeLogoutPending}} style={[S.btn,{marginTop:8},(!cloudReady||authBusy||rangeLogoutPending)&&{opacity:0.45}]} onPress={enterGuestMode}><Text style={S.btnText}>👻 KONTYNUUJ JAKO GOŚĆ</Text></TouchableOpacity>
          </View>
        </ScrollView></KeyboardAvoidingView></SafeAreaView></View>
      </ImageBackground>
    );
  }

  if (!ready) {
    return (
      <SafeAreaView style={S.container}>
        <View style={S.loading}>
          <Text style={S.title}>GRAFIK PRACY</Text>
          <Text accessibilityLiveRegion="polite" style={S.muted}>Ładowanie danych…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <ImageBackground source={require('./icon-512.png')} resizeMode="cover" style={S.background}>
      <View style={S.scrim}>
        {tab==='moje' && canViewMine&&<MojeBackdrop/>}
        <SafeAreaView edges={['top','left','right']} style={S.container}>
          <AppUpdateBanner update={appUpdate} onDismiss={()=>setAppUpdate(null)}/>
          {cloudUpdated && !scheduleConfirmation && !settingsConfirmation && <View pointerEvents="none" style={S.cloudBannerOverlay}><View style={S.cloudBanner}><Text accessibilityLiveRegion="polite" style={S.cloudBannerText}>☁️ Odczytano aktualizację grafiku z serwera</Text></View></View>}
          {centralAdminExport && !!scheduleExportWarning && <View style={S.cloudBanner}><Text testID="schedule-export-warning" accessibilityRole="alert" style={S.cloudBannerText}>{scheduleExportWarning}</Text></View>}
          {CENTRAL_API_ENABLED && cloudUser && cloudRole==='admin' && !guestMode && !!scheduleConfirmation && <View style={S.cloudBanner}><Text testID="main-schedule-confirmation" accessibilityLiveRegion="polite" style={S.cloudBannerText}>{scheduleConfirmation}</Text></View>}
          {CENTRAL_API_ENABLED && cloudUser && cloudRole==='admin' && !guestMode && !!settingsConfirmation && <View style={S.cloudBanner}><Text testID="main-settings-confirmation" accessibilityLiveRegion="polite" style={S.cloudBannerText}>{settingsConfirmation}</Text></View>}
          {!!localStorageError && <View style={S.cloudBanner}><Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={S.cloudBannerText}>⚠️ {localStorageError}</Text></View>}
          {CENTRAL_API_ENABLED && cloudUser && <View style={S.cloudStatus}>
            <Text style={S.cloudStatusText}>☁️ {cloudRole==='admin'?'Administrator':cloudRole==='locator'?'Lokalizator':'Pracownik'} · {cloudUser.email}</Text>
            {cloudError && (tab==='grafik' || !String(cloudError).includes('REVISION_CONFLICT')) ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={S.cloudStatusText}>⚠️ {cloudError}</Text> : null}
          </View>}

          {tab==='grafik' ? (rangeEligible&&scheduleRangeMode!=='weekly'?<ScheduleRangePanel key={JSON.stringify([rangeScope,rangeInitialPerson])} mode={scheduleRangeMode} onMode={selectScheduleRangeMode} initialAnchor={wkKey} initialPerson={rangeInitialPerson} scope={rangeScope} session={rangeSession} authorizeParent={rangeAuthorized} defaultPeople={DEFAULT_PEOPLE} saveFile={saveFileToDevice} forgetFolder={forgetRangeExportFolder} shareFile={shareFile} printPdf={printSchedulePdf} ownerReadBack={personalAccess&&cloudRole==='employee'&&cloudUser.role==='employee'}/>:schedule) : tab==='teraz' ? <NowDashboard key={fleetKey} fleetEnabled={fleetEnabled} fleetCurrent={fleetCurrent} fleetSlotRef={fleetSlotRef} weeks={weeks} rotation={rotation} warehouse={warehouse} times={times} personColors={personColors} weekConfigs={weekConfigs} cloudUser={cloudUser} vehicleRegistration={vehicleRegistration} people={PEOPLE}/> : tab==='auto' ? <LiveLocationDashboard vehicleRegistration={vehicleRegistration} warehouseGeo={warehouseGeo} reportHistory={reportHistory} onApplySuggestion={applyLocationSuggestion} cloudUser={cloudUser} personColors={personColors} times={times} weeks={weeks} weekConfigs={weekConfigs} hours={hours}/> : tab==='moje' && canViewKamag ? <KamagPanel key={cloudUser.uid} ownerUid={cloudUser.uid} role={cloudRole} people={PEOPLE} activeKeys={ACTIVE_PERSON_KEYS}/> : tab==='moje' && canViewAvailability ? <AvailabilityPanel key={`${cloudUser.uid}:${cloudUser.personKey}`} ownerUid={cloudUser.uid} personKey={cloudUser.personKey}/> : tab==='summary' ? (    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:130}}>
      {header}
      {!summaryAllowed?<View testID="summary-access-notice" style={S.summaryHero}>
        <Text style={S.summaryTitle}>Podsumowanie tygodnia</Text>
        <Text style={S.muted}>{guestMode?'Zaloguj się, aby zobaczyć własne podsumowanie tygodnia.':'Podsumowanie wymaga potwierdzonego konta i powiązania z grafikiem.'}</Text>
        {guestMode&&<TouchableOpacity accessibilityRole="button" accessibilityLabel="Wróć do logowania" style={[S.btn,{marginTop:10}]} onPress={returnToLogin}><Text style={S.btnText}>ZALOGUJ SIĘ</Text></TouchableOpacity>}
      </View>:<>
      <View style={S.summaryHero}>
        <Text style={S.summaryEyebrow}>ROZLICZENIE CZASU I WYNAGRODZEŃ</Text>
        <Text style={S.summaryTitle}>Podsumowanie tygodnia</Text>
        <Text style={S.muted}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))}</Text>
      </View>
      {!summaryWeekConfirmed?<Text testID="summary-week-unconfirmed" accessibilityLiveRegion="polite" style={S.helpLine}>Nie można potwierdzić danych wybranego tygodnia. Oczekujemy na aktualny grafik z serwera.</Text>:<>
      {cloudRole==='admin' && <View style={[S.row,{marginBottom:12}]}>
        <TouchableOpacity accessibilityRole="button" accessibilityState={{selected:summaryPerson==='all'}} aria-pressed={Platform.OS==='web'?summaryPerson==='all':undefined} style={[S.chip,S.summaryFilter,summaryPerson==='all'&&S.active]} onPress={()=>setSummaryPerson('all')}><Text style={S.btnText}>Wszyscy</Text></TouchableOpacity>
        {PERSON_KEYS.map(key=><TouchableOpacity key={key} accessibilityRole="button" accessibilityState={{selected:summaryPerson===key}} aria-pressed={Platform.OS==='web'?summaryPerson===key:undefined} style={[S.chip,S.summaryFilter,summaryPerson===key&&S.active]} onPress={()=>setSummaryPerson(key)}><Text style={S.btnText}>{PEOPLE[key]?.name||key}</Text></TouchableOpacity>)}
      </View>}
      {selectedSummaryKeys.map(key=>{
        const item=totals[key]||{shifts:0,hours:0,money:0};
        return <View key={key} style={[S.reportCard,{borderLeftWidth:4,borderLeftColor:personColor(key)}]}>
          <Text style={S.summaryTitle}>{PEOPLE[key]?.name||key}</Text>
          <View style={S.summaryStats}>
            <View style={S.summaryStat}><Text style={S.summaryValue}>{item.shifts}</Text><Text style={S.summaryLabel}>ZMIAN</Text></View>
            <View style={S.summaryDivider}/>
            <View style={S.summaryStat}><Text style={S.summaryValue}>{item.hours} h</Text><Text style={S.summaryLabel}>GODZIN</Text></View>
            <View style={S.summaryDivider}/>
            <View style={S.summaryStat}><Text style={S.summaryValue}>{item.money} zł</Text><Text style={S.summaryLabel}>WYPŁATA</Text></View>
          </View>
        </View>;
      })}
      <Text style={S.section}>Kalendarz przepracowanych dni</Text>
      {currentWeek.map((day,index)=>{
        const assigned=day.shifts.filter(shift=>shift.person && (summaryViewPerson==='all'||shift.person===summaryViewPerson));
        return <View key={day.dayIndex} style={[S.option,{alignItems:'center',borderLeftWidth:4,borderLeftColor:assigned.length?personColor(assigned[0].person):'#475569'}]}>
          <View style={{flex:1}}>
            <Text style={S.optionText}>{DAYS[index]} · {shortDate(addDays(weekStart,index))}</Text>
            <Text style={S.muted}>{assigned.length?assigned.map(shift=>PEOPLE[shift.person]?.name||shift.person).join(' / '):'WOLNE'}</Text>
          </View>
          <Text style={[S.dayBadge,{backgroundColor:assigned.length?'#2563eb':'#475569',color:'#fff'}]}>{assigned.length?'PRACA':'WOLNE'}</Text>
        </View>;
      })}
      {summaryViewPerson!=='all' && selectedWorkDays.length===0 && <Text accessibilityLiveRegion="polite" style={S.helpLine}>W tym tygodniu nie ma przypisanych zmian dla wybranego pracownika.</Text>}
      </>}
      </>}
    </ScrollView>) : cloudRole==='locator' ? locatorSettings : settings}
          {Platform.OS==='web' && <View style={S.webNav}>
            {[
              ['teraz','🟢','Teraz'],...(cloudRole==='locator' ? [] : [['grafik','📅','Grafik']]),['auto','📍','Auto / GPS'],
              ...(cloudRole==='locator' ? [] : [['summary','📊','Mój tydzień']]),...(canViewMine ? [['moje',null,'MOJE']] : []),['ustawienia','⚙️','Ustawienia']
            ].map(([key,icon,label])=>
              <TouchableOpacity key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected:tab===key}} aria-pressed={tab===key} style={[S.webNavBtn,tab===key&&S.webNavActive]} onPress={()=>setTab(key)}>
                {key==='moje'?<MojeTruckIcon/>:<Text style={S.webNavIcon}>{icon}</Text>}<Text style={S.webNavText}>{label}</Text>
              </TouchableOpacity>
            )}
          </View>}
          {editModal}
          {employeeDialog}
          {colorModal}
          {helpModal}
          {exportModalDialog}
          {durationRepairVisible&&<Modal visible={true} transparent animationType="slide" onRequestClose={()=>setDurationRepairDraft(null)}><View style={S.overlay}><View style={[S.modal,{maxHeight:'90%'}]}><Text style={S.modalTitle}>Potwierdź naprawę całego tygodnia</Text><ScrollView style={{flexShrink:1}}><Text style={S.helpLine}>{durationRepairDraft?.message}</Text></ScrollView><TouchableOpacity style={S.generateFull} onPress={()=>{const pending=durationRepairDraft;setDurationRepairDraft(null);pending?.apply();}}><Text style={S.btnText}>POTWIERDŹ WSZYSTKIE ZMIANY</Text></TouchableOpacity><TouchableOpacity style={S.closeBtn} onPress={()=>setDurationRepairDraft(null)}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity></View></View></Modal>}
          {templateDialogView}
          {conditionModalDialog}
          {offModalDialog}
          {swapModalDialog}
          {pinDialog}
          {backupDialog}
          {reportModalDialog}
          {reportAlarmDialog}
          {recoveryLedgerDialog}
          {weekSetupDialog}
          <Modal visible={!!mainBlock} transparent animationType="fade" onRequestClose={()=>setMainBlock('')}><View style={S.overlay}><View style={[S.modal,{borderWidth:2,borderColor:'#ef4444'}]}><Text style={S.modalTitle}>Nie zapisano grafiku</Text><Text testID="main-availability-block" accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{color:'#ffadad',fontWeight:'800',fontSize:16,marginVertical:14}}>{mainBlock}</Text><TouchableOpacity accessibilityRole="button" style={S.btn} onPress={()=>setMainBlock('')}><Text style={S.btnText}>ZAMKNIJ</Text></TouchableOpacity></View></View></Modal>

          {Platform.OS!=='web' && <View style={[S.nav,{paddingBottom:Math.max(insets.bottom,4)}]}>
            <View style={S.navDock}>
              {[
                ['teraz','🟢','Teraz'],
                ...(cloudRole==='locator' ? [] : [['grafik','📅','Grafik']]),
                ['auto','📍','Auto'],
                ...(cloudRole==='locator' ? [] : [['summary','📊','Mój tydzień']]),
                ...(canViewMine ? [['moje',null,'MOJE']] : []),
                ['ustawienia','⚙️','Ustaw.']
              ].map(([key,icon,label])=>(
                <TouchableOpacity key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected:tab===key}}
                  style={[S.navBtn,tab===key&&S.navActive]} onPress={()=>setTab(key)} activeOpacity={0.78}>
                  {key==='moje'?<MojeTruckIcon/>:<Text style={S.navIcon}>{icon}</Text>}
                  <Text numberOfLines={2} style={[S.navText,tab===key&&S.navTextActive]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>}
        </SafeAreaView>
      </View>
    </ImageBackground>
  );
}

// The login card lives in a scroll view. Only dialogs have a height limit.
const modalSurface = {backgroundColor:'#171d27',borderRadius:22,padding:18,borderWidth:1,borderColor:'#374254',shadowColor:'#000',shadowOpacity:0.35,shadowRadius:18,elevation:12};
const S = StyleSheet.create({
  nav:{flexShrink:0,backgroundColor:'rgba(9,12,18,0.98)',borderTopWidth:1,borderTopColor:'#303a4a',paddingHorizontal:4,paddingTop:5,paddingBottom:4},
  navDock:{width:'100%',flexDirection:'row',alignItems:'stretch',justifyContent:'space-around'},
  navBtn:{flex:1,minWidth:0,minHeight:54,alignItems:'center',justifyContent:'center',paddingHorizontal:2,paddingVertical:5,borderRadius:10},
  navActive:{backgroundColor:'rgba(63,120,237,0.18)'},
  navIcon:{fontSize:21,lineHeight:25,textAlign:'center'},
  navText:{color:'#9aa4b5',fontSize:10,fontWeight:'700',textAlign:'center',marginTop:1},
  navTextActive:{color:'#ffffff'},
  webNav:{flexShrink:0,width:'100%',flexDirection:'row',alignItems:'stretch',justifyContent:'space-around',backgroundColor:'rgba(9,12,18,0.98)',borderTopWidth:1,borderTopColor:'#303a4a',paddingHorizontal:4,paddingTop:5,paddingBottom:5},
  webNavBtn:{flex:1,minWidth:0,minHeight:58,alignItems:'center',justifyContent:'center',paddingHorizontal:2,paddingVertical:5,borderRadius:10},
  webNavActive:{backgroundColor:'rgba(63,120,237,0.18)'},
  webNavIcon:{fontSize:21,lineHeight:25,textAlign:'center'},
  webNavText:{color:'#9aa4b5',fontSize:10,fontWeight:'700',textAlign:'center',marginTop:1},
  background:{flex:1,backgroundColor:'#090c12'},
  scrim:{flex:1,backgroundColor:'rgba(6,9,14,0.88)'},
  container:{flex:1,backgroundColor:'transparent'},
  content:{flex:1,width:'100%',maxWidth:760,alignSelf:'center',paddingHorizontal:12,paddingTop:10,paddingBottom:12},
  loading:{flex:1,justifyContent:'center',alignItems:'center',padding:20},
  header:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:20,padding:18,marginBottom:12,flexDirection:'row',alignItems:'center',borderWidth:1,borderColor:'#344054',shadowColor:'#000',shadowOpacity:0.22,shadowRadius:10,shadowOffset:{width:0,height:4},elevation:4},
  title:{color:'#f8fafc',fontSize:28,fontWeight:'900',letterSpacing:0.6},
  muted:{color:'#9299a8',fontSize:14,marginTop:4},
  help:{width:42,height:42,borderRadius:21,backgroundColor:'#303744',alignItems:'center',justifyContent:'center'},
  helpText:{color:'#fff',fontSize:23,fontWeight:'900'},
  row:{flexDirection:'row',gap:8,flexWrap:'wrap',marginBottom:9},
  btn:{backgroundColor:'#202733',borderRadius:13,padding:13,minHeight:45,justifyContent:'center',borderWidth:1,borderColor:'#303a4a'},
  active:{backgroundColor:'#3f78ed',borderColor:'#5d8ff5'},
  btnText:{color:'#fff',fontWeight:'800',textAlign:'center'},
  generate:{flex:1,minWidth:125,backgroundColor:'#3f78ed',borderRadius:13,padding:13,alignItems:'center',justifyContent:'center',shadowColor:'#3f78ed',shadowOpacity:0.22,shadowRadius:8,elevation:3},
  weekBtn:{flex:1,minWidth:95,backgroundColor:'#2a303b',borderRadius:12,padding:12,alignItems:'center'},
  weekSummary:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:16,padding:10,marginBottom:9,borderWidth:1,borderColor:'#303a4a',flexDirection:'row',alignItems:'center'},
  weekSummaryItem:{flex:1,alignItems:'center'},
  weekSummaryValue:{color:'#fff',fontSize:17,fontWeight:'900'},
  weekSummaryLabel:{color:'#8f98a8',fontSize:10,fontWeight:'800',marginTop:2},
  weekSummaryDivider:{width:1,height:30,backgroundColor:'#303a4a'},
  todayMini:{backgroundColor:'#263858',borderRadius:11,paddingVertical:9,paddingHorizontal:10,marginLeft:7},
  todayMiniText:{color:'#dbe7ff',fontSize:11,fontWeight:'900'},
  swapBtn:{backgroundColor:'#2a303b',borderRadius:12,padding:13,alignItems:'center',marginBottom:12},
  summaryHero:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:20,padding:17,marginBottom:12,borderWidth:1,borderColor:'#303a4a'},
  summaryEyebrow:{color:'#8fa1bd',fontSize:11,fontWeight:'900',letterSpacing:1},
  summaryTitle:{color:'#fff',fontSize:18,fontWeight:'900',marginTop:5},
  summaryFilter:{maxWidth:'100%',marginRight:0,minHeight:48,justifyContent:'center'},
  summaryStats:{flexDirection:'row',alignItems:'center',marginTop:16},
  summaryStat:{flex:1,alignItems:'center'},
  summaryValue:{color:'#fff',fontSize:21,fontWeight:'900'},
  summaryLabel:{color:'#8f99aa',fontSize:11,fontWeight:'800',marginTop:2},
  summaryDivider:{width:1,height:34,backgroundColor:'#303a4a'},
  reportCard:{backgroundColor:'rgba(25,29,38,0.94)',borderRadius:14,padding:12,marginBottom:8,borderWidth:1,borderColor:'#2b3240'},
  reportOverlay:{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'flex-end'},
  reportSheet:{backgroundColor:'#191d26',borderTopLeftRadius:26,borderTopRightRadius:26,maxHeight:'94%',paddingTop:8,borderWidth:1,borderColor:'#303745'},
  sheetHandle:{width:42,height:4,borderRadius:2,backgroundColor:'#596273',alignSelf:'center',marginBottom:8},
  sheetHeader:{flexDirection:'row',alignItems:'center',paddingHorizontal:18,paddingBottom:8},
  sheetSub:{color:'#8f98a8',fontSize:12,marginTop:-3},
  sheetClose:{width:38,height:38,borderRadius:19,backgroundColor:'#2a303b',alignItems:'center',justifyContent:'center'},
  sheetCloseText:{color:'#fff',fontSize:18,fontWeight:'900'},
  statusGrid:{flexDirection:'row',flexWrap:'wrap',gap:8,paddingHorizontal:18},
  statusTile:{width:'48%',minHeight:58,backgroundColor:'#222732',borderRadius:13,padding:11,justifyContent:'center',borderWidth:1,borderColor:'#2e3542'},
  statusTileActive:{backgroundColor:'#303b58',borderColor:'#467ff1'},
  statusTileText:{color:'#d4d9e2',fontSize:12,fontWeight:'800',paddingRight:16},
  statusTileTextActive:{color:'#fff'},
  statusCheck:{position:'absolute',right:9,top:8,color:'#79a3ff',fontSize:18,fontWeight:'900'},
  fieldLabel:{color:'#8f98a8',fontSize:12,fontWeight:'800',marginHorizontal:18,marginBottom:5},
  chipRow:{paddingHorizontal:18,paddingBottom:2},
  durationGrid:{flexDirection:'row',flexWrap:'wrap',gap:7,paddingHorizontal:18},
  durationTile:{backgroundColor:'#2a303b',borderRadius:10,paddingVertical:11,paddingHorizontal:12},
  continuityHint:{color:'#9db9ff',fontSize:12,lineHeight:17,marginHorizontal:18,marginTop:7,marginBottom:4,fontWeight:'700'},
  reportInput:{marginHorizontal:18,backgroundColor:'#11151c',color:'#fff',borderRadius:11,padding:12,fontSize:15,marginBottom:10},
  reportPreview:{marginHorizontal:18,backgroundColor:'#11151c',borderRadius:14,padding:14,borderWidth:1,borderColor:'#303745'},
  reportPreviewText:{color:'#fff',fontSize:15,lineHeight:21,fontWeight:'700'},
  reportFooter:{paddingHorizontal:18,paddingTop:8,paddingBottom:12,borderTopWidth:1,borderTopColor:'#2b313d',backgroundColor:'#191d26'},
  sheetCancel:{alignItems:'center',padding:10},
  sheetCancelText:{color:'#9ca5b5',fontWeight:'800'},
  overlay:{flex:1,backgroundColor:'rgba(0,0,0,0.82)',justifyContent:'center',padding:14},
  modal:{...modalSurface,maxHeight:'88%'},
  loginCard:{...modalSurface,width:'100%',maxWidth:480,alignSelf:'center',flexShrink:0},
  modalTitle:{color:'#fff',fontSize:23,fontWeight:'900',marginBottom:8},
  modalOpt:{backgroundColor:'#2a303b',borderRadius:11,padding:13,marginTop:7},
  chip:{backgroundColor:'#2a303b',padding:11,borderRadius:11,marginRight:7},
  closeBtn:{backgroundColor:'#3f78ed',padding:15,borderRadius:13,alignItems:'center',marginTop:10,shadowColor:'#3f78ed',shadowOpacity:0.18,shadowRadius:7,elevation:3},
  helpLine:{color:'#c7ccd6',fontSize:15,lineHeight:22,marginBottom:7},
  pinInput:{backgroundColor:'#11151c',color:'#fff',borderRadius:12,padding:15,fontSize:25,textAlign:'center',letterSpacing:10,marginVertical:12},
  tableCard:{backgroundColor:'rgba(25,29,38,0.97)',borderRadius:16,borderWidth:1,borderColor:'#303745',overflow:'hidden',marginBottom:12},
  exportCard:{backgroundColor:'#151922',borderRadius:10,borderColor:'#394252',margin:0},
  tableTitleRow:{flexDirection:'row',alignItems:'center',padding:12,borderBottomWidth:1,borderBottomColor:'#303745'},
   legendRow:{flexDirection:'row',flexWrap:'wrap',gap:6,padding:8,borderBottomWidth:1,borderBottomColor:'#303745'},
   legendItem:{paddingHorizontal:9,paddingVertical:5,borderRadius:8},
   legendText:{fontSize:10,fontWeight:'900'},
  tableTitle:{color:'#fff',fontSize:18,fontWeight:'900'},
  tableSubtitle:{color:'#9da5b4',fontSize:11,marginTop:3},
  tableWarehouse:{color:'#b9c9ff',fontWeight:'900',fontSize:12},
  tableHeader:{flexDirection:'row',backgroundColor:'#303744'},
  tableRow:{flexDirection:'row',borderTopWidth:1,borderTopColor:'#303745'},
  tableCell:{padding:8,justifyContent:'center'},
  tableDayCell:{width:'24%'},
  tableShiftCell:{width:'38%'},
  tableHead:{color:'#fff',fontWeight:'900',fontSize:12,textAlign:'center'},
  tableDay:{color:'#fff',fontWeight:'800',fontSize:11},
  tableShift:{minHeight:68,borderLeftWidth:1,borderLeftColor:'#303745'},
  tablePerson:{color:'#fff',fontSize:12,fontWeight:'900',textAlign:'center'},
  tableMeta:{color:'#9da5b4',fontSize:9,textAlign:'center',marginTop:2},
  colorPreview:{width:22,height:22,borderRadius:11,borderWidth:1,borderColor:'rgba(255,255,255,0.35)'},
  palette:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',paddingVertical:8},
  colorSwatch:{width:44,height:44,borderRadius:22,margin:7,alignItems:'center',justifyContent:'center',borderWidth:2,borderColor:'transparent'},
  colorSelected:{borderColor:'#fff',transform:[{scale:1.12}]},
  colorCheck:{fontSize:24,fontWeight:'900'},
  cloudBannerOverlay:{position:'absolute',top:8,left:0,right:0,alignItems:'center',zIndex:1000,elevation:1000},
  cloudBanner:{backgroundColor:'#1d6b45',padding:9,marginHorizontal:14,borderRadius:10,maxWidth:520,width:'92%'},
  cloudBannerText:{color:'#fff',fontWeight:'900',textAlign:'center'},
  cloudStatus:{backgroundColor:'rgba(25,29,38,0.94)',padding:7,marginHorizontal:14,borderRadius:9,marginBottom:7,borderWidth:1,borderColor:'#2b3240'},
  swapMini:{marginTop:6,paddingVertical:4},
  listExportRow:{paddingVertical:8,borderBottomWidth:1,borderBottomColor:'#2b3240'},
  listExportDay:{color:'#fff',fontWeight:'900',fontSize:13},
  listExportItem:{color:'#cbd5e1',fontSize:12,marginTop:3},
  proposalCard:{backgroundColor:'rgba(25,29,38,0.94)',borderRadius:14,padding:12,marginBottom:8,borderWidth:1,borderColor:'#2b3240'},
  cloudStatusText:{color:'#9fd5ff',fontSize:11,textAlign:'center',fontWeight:'800'},
  backupInput:{backgroundColor:'#11151c',color:'#fff',borderRadius:12,padding:12,fontSize:12,minHeight:260,maxHeight:420},
  rememberRow:{flexDirection:'row',alignItems:'center',gap:10,paddingVertical:12},
  rememberBox:{width:24,height:24,borderRadius:6,borderWidth:2,borderColor:'#667085',alignItems:'center',justifyContent:'center'},
  rememberBoxActive:{backgroundColor:'#467ff1',borderColor:'#467ff1'},
  rememberCheck:{color:'#fff',fontSize:18,fontWeight:'900'},
  debtCard:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:16,padding:14,marginBottom:12,borderWidth:1,borderColor:'#465674'},
  debtTitle:{color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7},
  debtPositive:{color:'#ffbd66',fontWeight:'900'},
  recoveryApprove:{backgroundColor:'#2e7d5b',borderRadius:12,padding:13,marginTop:10,alignItems:'center',borderWidth:1,borderColor:'#49a878'},
  recoveryApproveText:{color:'#fff',fontWeight:'900',fontSize:12,textAlign:'center'},

  actionText:{color:'#8fb4ff',fontSize:12,fontWeight:'800',paddingVertical:5,paddingHorizontal:7},
  actions:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',justifyContent:'flex-end',gap:7,marginTop:8,borderTopWidth:1,borderTopColor:'#303745',paddingTop:6},
  between:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  check:{color:'#65d6a2',fontSize:18,fontWeight:'900'},
  danger:{backgroundColor:'#7f2935',borderColor:'#b84a58',borderWidth:1,borderRadius:13,padding:13,minHeight:46,alignItems:'center',justifyContent:'center',marginTop:8},
  day:{backgroundColor:'rgba(25,29,38,0.96)',borderWidth:1,borderColor:'#303745',borderRadius:15,padding:12,marginBottom:10},
  dayBadge:{backgroundColor:'#303b50',color:'#cbd5e1',fontSize:11,fontWeight:'900',paddingHorizontal:9,paddingVertical:5,borderRadius:20,overflow:'hidden'},
  dayTitle:{color:'#f8fafc',fontSize:19,fontWeight:'900'},
  dayTitleRow:{flexDirection:'row',alignItems:'center',gap:8,flexWrap:'wrap'},
  dayToday:{borderColor:'#4f8cff',borderWidth:2,backgroundColor:'rgba(38,56,88,0.72)'},
  delete:{color:'#ff8585',fontSize:12,fontWeight:'800',paddingVertical:5,paddingHorizontal:7},
  generateFull:{width:'100%',backgroundColor:'#2877ed',borderRadius:13,padding:14,minHeight:48,alignItems:'center',justifyContent:'center',marginTop:8,marginBottom:8},
  input:{backgroundColor:'#111722',color:'#f8fafc',borderColor:'#3a4659',borderWidth:1,borderRadius:10,paddingHorizontal:12,paddingVertical:10,fontSize:15,minHeight:44,marginBottom:7},
  lockText:{color:'#9aa8bd',fontSize:17,fontWeight:'900',paddingHorizontal:5},
  locked:{borderColor:'#718096',borderStyle:'dashed',opacity:0.82},
  option:{backgroundColor:'rgba(25,29,38,0.96)',borderRadius:13,borderWidth:1,borderColor:'#303745',padding:12,marginBottom:8,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:9},
  optionActive:{backgroundColor:'rgba(47,91,164,0.32)',borderColor:'#4f8cff'},
  optionText:{color:'#f1f5f9',fontSize:14,fontWeight:'700',flexShrink:1},
  person:{backgroundColor:'#202733',borderRadius:12,borderWidth:1,borderColor:'#394354',padding:11,marginTop:6,minHeight:62,justifyContent:'center'},
  personSub:{color:'#aab4c4',fontSize:11,marginTop:3,fontWeight:'600'},
  personText:{color:'#f8fafc',fontSize:15,fontWeight:'900',textAlign:'center'},
  section:{color:'#e8edf5',fontSize:16,fontWeight:'900',marginTop:15,marginBottom:7},
  sep:{color:'#9aa4b5',fontSize:16,fontWeight:'800',paddingHorizontal:5},
  settingsEyebrow:{color:'#8fa1bd',fontSize:10,fontWeight:'900',letterSpacing:1.5},
  settingsHero:{backgroundColor:'rgba(20,25,34,0.98)',borderRadius:18,borderWidth:1,borderColor:'#3a4659',padding:16,marginBottom:13},
  settingsSub:{color:'#9ca8ba',fontSize:12,lineHeight:17,marginTop:5},
  settingsTitle:{color:'#f8fafc',fontSize:21,fontWeight:'900',marginTop:4},
  shift:{backgroundColor:'#202733',borderRadius:12,borderWidth:1,borderColor:'#3a4659',padding:12,minHeight:76},
  shiftTitle:{color:'#9eabc0',fontSize:11,fontWeight:'900',letterSpacing:0.5},
  time:{color:'#e2e8f0',fontSize:12,fontWeight:'800'},
  timeBox:{backgroundColor:'rgba(25,29,38,0.94)',borderRadius:13,borderWidth:1,borderColor:'#303745',padding:12,marginVertical:7},
  timeRow:{flexDirection:'row',alignItems:'center',gap:7,marginBottom:7},
  todayBadge:{backgroundColor:'#1d6b45',color:'#fff',fontSize:9,fontWeight:'900',paddingHorizontal:7,paddingVertical:4,borderRadius:10,overflow:'hidden'},
  white:{color:'#f8fafc',fontSize:13,fontWeight:'800',minWidth:24},

});
export default function App() {
  return <SafeAreaProvider><AppContent /></SafeAreaProvider>;
}
