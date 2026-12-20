<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIconUrl from "leaflet/dist/images/marker-icon.png";
import markerIconRetinaUrl from "leaflet/dist/images/marker-icon-2x.png";
import markerShadowUrl from "leaflet/dist/images/marker-shadow.png";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import {
  formatAttendanceTime,
  getAttendanceDisplayName,
  getJakartaDate,
  getNextAttendanceSession
} from "../domain/attendance.js";
import { requestConfirmation } from "../domain/confirmation.js";
import {
  getDistanceBetweenCoordinatesMeters,
  isWithinAttendanceGeofence
} from "../domain/attendanceGeofence.js";
import { watchForToast } from "../domain/toast.js";
import DateRangePicker from "./DateRangePicker.vue";

const ATTENDANCE_PHOTO_BUCKET = "attendance-photos";
const MAX_PHOTO_SIZE = 250_000;
const ATTENDANCE_PHOTO_MAX_DIMENSIONS = [1280, 1024, 800, 640];
const ATTENDANCE_PHOTO_QUALITIES = [0.86, 0.76, 0.66, 0.56];
const ATTENDANCE_GEOFENCE_RADIUS_METERS = 100;
const ATTENDANCE_GEOFENCE_RADIUS_OPTIONS = [50, 100, 150, 200, 300];

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true }
});
const emit = defineEmits(["attendance-updated"]);

const isAdmin = computed(() => props.role === "admin" || props.role === "superadmin");
const today = ref(getJakartaDate());
const startDate = ref(`${today.value.slice(0, 7)}-01`);
const endDate = ref(today.value);
const records = ref([]);
const recordsWarning = ref("");
const attendanceLocation = ref(null);
const attendanceRadiusDraft = ref(ATTENDANCE_GEOFENCE_RADIUS_METERS);
const attendanceMapElement = ref(null);
const attendanceMapDraft = ref(null);
const mapLocationChecking = ref(false);
const locationLoading = ref(false);
const locationPending = ref(false);
const locationChecking = ref(false);
const locationError = ref("");
const todayRecords = ref([]);
const openRecord = ref(null);
const attendanceSessions = ref([{ number: 1, start_at: null, end_at: null }]);
const loadingRecords = ref(false);
const loadingToday = ref(false);
const actionPending = ref("");
const photoAction = ref("");
const cameraOpen = ref(false);
const cameraStarting = ref(false);
const cameraPreviewReady = ref(false);
const cameraStatus = ref("");
const cameraVideo = ref(null);
const capturedPhoto = ref(null);
const capturedPhotoUrl = ref("");
const errorMessage = ref("");
const recordsError = ref("");
const todayError = ref("");
const statusMessage = ref("");
const selectedRecord = ref(null);
const detailPhotos = ref([]);
const detailLoading = ref(false);
const detailError = ref("");
const deletingRecord = ref(null);
const deletePending = ref(false);
const deleteError = ref("");
let cameraStream = null;
let attendanceMap = null;
let attendanceMapMarker = null;
let attendanceMapRadius = null;
const canManageAttendanceLocation = computed(() => props.role === "superadmin");
const canSaveAttendanceMapLocation = computed(() =>
  Boolean(attendanceMapDraft.value) &&
  !mapLocationChecking.value &&
  !locationPending.value &&
  !locationLoading.value
);
const attendanceMapMatchesSavedLocation = computed(() => {
  const saved = attendanceLocation.value;
  const draft = attendanceMapDraft.value;
  return !saved || !draft ||
    (Number(saved.latitude) === draft.latitude &&
      Number(saved.longitude) === draft.longitude);
});
const attendanceMapMarkerIcon = L.icon({
  iconUrl: markerIconUrl,
  iconRetinaUrl: markerIconRetinaUrl,
  shadowUrl: markerShadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41]
});

const canClockIn = computed(() =>
  !locationLoading.value &&
  !locationError.value &&
  !locationChecking.value &&
  !openRecord.value &&
  Boolean(nextAttendanceSession.value) &&
  !actionPending.value &&
  !loadingToday.value &&
  !todayError.value
);
const canClockOut = computed(() =>
  !locationLoading.value &&
  !locationError.value &&
  !locationChecking.value &&
  Boolean(openRecord.value) &&
  !actionPending.value &&
  !loadingToday.value &&
  !todayError.value
);
const nextAttendanceSession = computed(() =>
  getNextAttendanceSession(attendanceSessions.value, todayRecords.value)
);
const completedAttendanceSessions = computed(() =>
  todayRecords.value.filter(record => record.clock_out_at).length
);
const attendanceStatusLabel = computed(() => {
  if (openRecord.value) {
    const sameAttendanceDay = openRecord.value.attendance_date === today.value;
    const sessionNumber = openRecord.value.session_number || 1;
    const sessionCount = sameAttendanceDay
      ? `/${attendanceSessions.value.length}`
      : "";
    return `${translate("Clock In aktif")} · ${translate("Sesi")} ${sessionNumber}${sessionCount}`;
  }
  if (todayRecords.value.length >= attendanceSessions.value.length) {
    return translate("Semua sesi absensi hari ini selesai.");
  }
  if (!nextAttendanceSession.value) {
    return translate("Tidak ada sesi Clock In lain yang tersedia hari ini.");
  }
  if (completedAttendanceSessions.value) {
    return `${translate("Sesi berikutnya:")} ${nextAttendanceSession.value.number}/${attendanceSessions.value.length}`;
  }
  return `${translate("Kamu belum absen!")} · ${translate("Sesi")} ${nextAttendanceSession.value.number}/${attendanceSessions.value.length}`;
});

watchForToast(errorMessage);
watchForToast(statusMessage, "success");

function getDeviceCoordinates() {
  if (!navigator.geolocation) {
    return Promise.reject(new Error("Perangkat tidak mendukung layanan lokasi."));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      position => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude
      }),
      error => {
        const message = error.code === error.PERMISSION_DENIED
          ? "Izin lokasi ditolak. Aktifkan izin lokasi untuk melakukan absensi."
          : error.code === error.POSITION_UNAVAILABLE
            ? "Lokasi perangkat tidak tersedia. Periksa GPS lalu coba lagi."
            : "Lokasi perangkat tidak merespons. Coba lagi di area dengan sinyal GPS yang baik.";
        reject(new Error(message));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
  });
}

function updateAttendanceMapSelection(coordinates) {
  const latitude = Number(coordinates.latitude ?? coordinates.lat);
  const longitude = Number(coordinates.longitude ?? coordinates.lng);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    throw new Error("Koordinat titik pada peta tidak valid.");
  }

  attendanceMapDraft.value = { latitude, longitude };
  if (!attendanceMap) return;

  const mapPoint = [latitude, longitude];
  if (!attendanceMapMarker) {
    attendanceMapMarker = L.marker(mapPoint, {
      draggable: true,
      icon: attendanceMapMarkerIcon,
      title: "Titik lokasi kerja"
    }).addTo(attendanceMap);
    attendanceMapMarker.on("dragend", event => {
      const position = event.target.getLatLng();
      updateAttendanceMapSelection({
        latitude: position.lat,
        longitude: position.lng
      });
    });
  } else {
    attendanceMapMarker.setLatLng(mapPoint);
  }

  if (!attendanceMapRadius) {
    attendanceMapRadius = L.circle(mapPoint, {
      radius: Number(attendanceRadiusDraft.value),
      color: "#16803c",
      fillColor: "#16803c",
      fillOpacity: 0.14,
      weight: 2
    }).addTo(attendanceMap);
  } else {
    attendanceMapRadius.setLatLng(mapPoint);
    attendanceMapRadius.setRadius(Number(attendanceRadiusDraft.value));
  }
}

function initializeAttendanceMap() {
  if (!canManageAttendanceLocation.value || !attendanceMapElement.value || attendanceMap) return;
  const savedLocation = attendanceMapDraft.value;
  const initialCenter = savedLocation
    ? [savedLocation.latitude, savedLocation.longitude]
    : [-2.5, 118];
  try {
    attendanceMap = L.map(attendanceMapElement.value).setView(
      initialCenter,
      savedLocation ? 17 : 5
    );
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(attendanceMap);
    attendanceMap.on("click", event => {
      updateAttendanceMapSelection(event.latlng);
    });
    if (savedLocation) updateAttendanceMapSelection(savedLocation);
  } catch (error) {
    console.error("Gagal menampilkan peta lokasi absensi:", error);
    locationError.value = `Peta lokasi absensi gagal ditampilkan: ${error.message}`;
  }
}

function updateAttendanceMapRadius() {
  if (attendanceMapRadius) {
    attendanceMapRadius.setRadius(Number(attendanceRadiusDraft.value));
  }
}

function formatMapCoordinates(coordinates) {
  return `${Number(coordinates.latitude).toFixed(6)}, ${Number(coordinates.longitude).toFixed(6)}`;
}

async function centerAttendanceMapOnDevice() {
  if (!canManageAttendanceLocation.value || mapLocationChecking.value) return;
  mapLocationChecking.value = true;
  locationError.value = "";
  statusMessage.value = "";
  try {
    const coordinates = await getDeviceCoordinates();
    updateAttendanceMapSelection(coordinates);
    attendanceMap?.setView([coordinates.latitude, coordinates.longitude], 17);
    statusMessage.value = "Lokasi perangkat ditampilkan di peta. Sesuaikan penanda jika perlu, lalu simpan titik.";
  } catch (error) {
    console.error("Gagal mengambil lokasi perangkat untuk peta:", error);
    locationError.value = `Lokasi perangkat gagal diambil: ${error.message}`;
  } finally {
    mapLocationChecking.value = false;
  }
}

async function loadAttendanceLocation() {
  locationLoading.value = true;
  locationError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data, error } = await supabase
      .from("attendance_location_settings")
      .select("id, latitude, longitude, radius_m, updated_at")
      .eq("id", true)
      .maybeSingle();
    if (error) throw error;
    attendanceLocation.value = data;
    attendanceRadiusDraft.value = Number(data?.radius_m) || ATTENDANCE_GEOFENCE_RADIUS_METERS;
    if (data) {
      updateAttendanceMapSelection({
        latitude: data.latitude,
        longitude: data.longitude
      });
      attendanceMap?.setView([data.latitude, data.longitude], 17);
    } else {
      attendanceMapDraft.value = null;
      if (attendanceMapMarker) attendanceMap.removeLayer(attendanceMapMarker);
      if (attendanceMapRadius) attendanceMap.removeLayer(attendanceMapRadius);
      attendanceMapMarker = null;
      attendanceMapRadius = null;
    }
  } catch (error) {
    console.error("Gagal memuat lokasi absensi:", error);
    locationError.value = `Pengaturan lokasi absensi gagal dimuat: ${error.message}`;
  } finally {
    locationLoading.value = false;
  }
}

async function persistAttendanceLocation(coordinates) {
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  const { error } = await supabase.rpc("set_attendance_location", {
    p_latitude: coordinates.latitude,
    p_longitude: coordinates.longitude,
    p_radius_m: attendanceRadiusDraft.value
  });
  if (error) throw error;
  await loadAttendanceLocation();
  if (locationError.value) throw new Error(locationError.value);
  statusMessage.value = `Lokasi kerja berhasil disimpan dengan radius ${attendanceRadiusDraft.value} meter.`;
}

async function setAttendanceLocation() {
  if (!canManageAttendanceLocation.value || locationPending.value) return;
  locationPending.value = true;
  locationError.value = "";
  statusMessage.value = "";
  try {
    const coordinates = await getDeviceCoordinates();
    updateAttendanceMapSelection(coordinates);
    attendanceMap?.setView([coordinates.latitude, coordinates.longitude], 17);
    await persistAttendanceLocation(coordinates);
  } catch (error) {
    console.error("Gagal menyimpan lokasi kerja:", error);
    locationError.value = `Lokasi kerja gagal disimpan: ${error.message}`;
  } finally {
    locationPending.value = false;
  }
}

async function saveAttendanceMapLocation() {
  if (!canManageAttendanceLocation.value || !attendanceMapDraft.value || locationPending.value) return;
  locationPending.value = true;
  locationError.value = "";
  statusMessage.value = "";
  try {
    await persistAttendanceLocation(attendanceMapDraft.value);
  } catch (error) {
    console.error("Gagal menyimpan titik peta absensi:", error);
    locationError.value = `Titik peta gagal disimpan: ${error.message}`;
  } finally {
    locationPending.value = false;
  }
}

async function saveAttendanceRadius() {
  if (
    !canManageAttendanceLocation.value ||
    !attendanceLocation.value ||
    locationPending.value
  ) return;
  const radius = Number(attendanceRadiusDraft.value);
  if (!ATTENDANCE_GEOFENCE_RADIUS_OPTIONS.includes(radius)) {
    locationError.value = "Pilih radius yang tersedia.";
    return;
  }

  locationPending.value = true;
  locationError.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { error } = await supabase.rpc("set_attendance_location", {
      p_latitude: Number(attendanceLocation.value.latitude),
      p_longitude: Number(attendanceLocation.value.longitude),
      p_radius_m: radius
    });
    if (error) throw error;
    await loadAttendanceLocation();
    if (locationError.value) throw new Error(locationError.value);
    statusMessage.value = `Radius absensi diperbarui menjadi ${radius} meter.`;
  } catch (error) {
    console.error("Gagal menyimpan radius absensi:", error);
    locationError.value = `Radius absensi gagal disimpan: ${error.message}`;
  } finally {
    locationPending.value = false;
  }
}

async function clearAttendanceLocation() {
  if (
    !canManageAttendanceLocation.value ||
    !attendanceLocation.value ||
    locationPending.value
  ) return;
  const confirmed = await requestConfirmation(
    translate("Menghapus titik akan menonaktifkan pembatasan lokasi bagi semua akun non-Kasir sampai titik baru dipasang."),
    {
      title: translate("Hapus titik lokasi absensi?"),
      confirmLabel: translate("Hapus titik"),
      tone: "danger"
    }
  );
  if (!confirmed) return;

  locationPending.value = true;
  locationError.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { error } = await supabase.rpc("clear_attendance_location");
    if (error) throw error;
    await loadAttendanceLocation();
    if (locationError.value) throw new Error(locationError.value);
    statusMessage.value = translate("Titik lokasi dihapus. Semua akun non-Kasir dapat absensi dari mana saja.");
  } catch (error) {
    console.error("Gagal menghapus titik lokasi absensi:", error);
    locationError.value = `Titik lokasi gagal dihapus: ${error.message}`;
  } finally {
    locationPending.value = false;
  }
}

function assertWithinAttendanceLocation(coordinates) {
  if (!attendanceLocation.value) return;
  if (!isWithinAttendanceGeofence(coordinates, attendanceLocation.value)) {
    const distance = Math.round(getDistanceBetweenCoordinatesMeters(
      coordinates,
      attendanceLocation.value
    ));
    throw new Error(
      `Kamu berada sekitar ${distance} meter dari lokasi kerja. Absensi hanya bisa dilakukan dalam radius ${attendanceLocation.value.radius_m} meter.`
    );
  }
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(date);
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

async function loadRecords() {
  recordsError.value = "";
  recordsWarning.value = "";
  if (!startDate.value || !endDate.value || startDate.value > endDate.value) {
    recordsError.value = "Rentang tanggal tidak valid.";
    records.value = [];
    return;
  }

  loadingRecords.value = true;
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const accountsById = new Map();
    if (isAdmin.value) {
      try {
        const { data: accountData, error: accountError } = await supabase.functions.invoke(
          "manage-users",
          { body: { action: "list_users" } }
        );
        if (accountError) throw accountError;
        if (!Array.isArray(accountData?.users)) {
          throw new Error(accountData?.error || "Respons daftar akun tidak valid.");
        }
        for (const account of accountData.users) {
          if (account?.id) accountsById.set(String(account.id), account);
        }
      } catch (error) {
        console.error("Gagal memuat nama akun untuk riwayat absensi:", error);
        recordsWarning.value = "Nama akun terbaru tidak dapat dimuat. Sebagian nama lama mungkin belum diperbarui.";
      }
    }

    let request = supabase
      .from("attendance_records")
      .select("id, user_id, employee_name, attendance_date, session_number, shift_code, clock_in_at, clock_in_photo_path, clock_out_at, clock_out_photo_path")
      .gte("attendance_date", startDate.value)
      .lte("attendance_date", endDate.value)
      .order("attendance_date", { ascending: false })
      .order("clock_in_at", { ascending: false });
    if (!isAdmin.value) request = request.eq("user_id", props.user.id);

    const loadedRecords = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await request.range(offset, offset + 499);
      if (error) throw error;
      const page = data || [];
      loadedRecords.push(...page);
      if (page.length < 500) break;
    }
    records.value = loadedRecords.map(record => ({
      ...record,
      employee_name: getAttendanceDisplayName(record, accountsById)
    }));
  } catch (error) {
    console.error("Gagal memuat absensi:", error);
    recordsError.value = `Riwayat absensi gagal dimuat: ${error.message}`;
  } finally {
    loadingRecords.value = false;
  }
}

async function loadCurrentAttendance() {
  today.value = getJakartaDate();
  loadingToday.value = true;
  todayError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const [todayResult, openResult, scheduleResult] = await Promise.all([
      supabase
        .from("attendance_records")
        .select("id, user_id, employee_name, attendance_date, session_number, shift_code, clock_in_at, clock_in_photo_path, clock_out_at, clock_out_photo_path")
        .eq("user_id", props.user.id)
        .eq("attendance_date", today.value)
        .order("session_number", { ascending: true }),
      supabase
        .from("attendance_records")
        .select("id, user_id, employee_name, attendance_date, session_number, shift_code, clock_in_at, clock_in_photo_path, clock_out_at, clock_out_photo_path")
        .eq("user_id", props.user.id)
        .is("clock_out_at", null)
        .order("clock_in_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.rpc("attendance_session_schedule", { p_schedule_date: today.value })
    ]);
    if (todayResult.error) throw todayResult.error;
    if (openResult.error) throw openResult.error;
    if (scheduleResult.error) throw scheduleResult.error;
    if (
      !scheduleResult.data ||
      !Array.isArray(scheduleResult.data.sessions) ||
      !scheduleResult.data.sessions.length
    ) {
      throw new Error("Data sesi jadwal absensi tidak valid.");
    }
    todayRecords.value = todayResult.data || [];
    openRecord.value = openResult.data;
    attendanceSessions.value = scheduleResult.data.sessions;
  } catch (error) {
    console.error("Gagal memuat status absensi hari ini:", error);
    todayError.value = `Status absensi gagal dimuat: ${error.message}`;
  } finally {
    loadingToday.value = false;
  }
}

function handleRecordsDateRange(range) {
  startDate.value = range.start;
  endDate.value = range.end;
  void loadRecords();
}

async function reloadAttendance() {
  await Promise.all([loadRecords(), loadCurrentAttendance()]);
}

function closeCamera() {
  cameraOpen.value = false;
  cameraPreviewReady.value = false;
  cameraStatus.value = "";
  photoAction.value = "";
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
  if (cameraVideo.value) {
    cameraVideo.value.pause();
    cameraVideo.value.srcObject = null;
  }
  clearCapturedPhoto();
}

function clearCapturedPhoto() {
  if (capturedPhotoUrl.value) URL.revokeObjectURL(capturedPhotoUrl.value);
  capturedPhotoUrl.value = "";
  capturedPhoto.value = null;
}

function cameraPermissionError(error) {
  if (["NotAllowedError", "PermissionDeniedError"].includes(error.name)) {
    return "Izin kamera ditolak. Izinkan akses kamera di pengaturan perangkat lalu coba lagi.";
  }
  if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
    return "Kamera tidak ditemukan pada perangkat ini.";
  }
  if (error.name === "NotReadableError" || error.name === "TrackStartError") {
    return "Kamera sedang digunakan aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.";
  }
  return `Kamera gagal dibuka: ${error.message || "kesalahan tidak diketahui."}`;
}

function playAndWaitForVideoFrame(video) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId;
    let videoFrameCallbackId;
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener("loadeddata", checkReady);
      video.removeEventListener("playing", checkReady);
      video.removeEventListener("resize", checkReady);
      if (videoFrameCallbackId && video.cancelVideoFrameCallback) {
        video.cancelVideoFrameCallback(videoFrameCallbackId);
      }
    };
    const finish = error => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const hasFrame = () =>
      !video.paused &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0;
    const checkReady = () => {
      if (hasFrame()) finish();
    };
    const checkVideoFrame = () => {
      checkReady();
      if (!settled && video.requestVideoFrameCallback) {
        videoFrameCallbackId = video.requestVideoFrameCallback(checkVideoFrame);
      }
    };
    video.addEventListener("loadeddata", checkReady);
    video.addEventListener("playing", checkReady);
    video.addEventListener("resize", checkReady);
    timeoutId = window.setTimeout(() => {
      const track = video.srcObject?.getVideoTracks?.()[0];
      finish(new Error(
        `Pratinjau tidak menerima frame (kamera ${track?.readyState || "unknown"}, video ${video.videoWidth}x${video.videoHeight}).`
      ));
    }, 10000);
    if (video.requestVideoFrameCallback) {
      videoFrameCallbackId = video.requestVideoFrameCallback(checkVideoFrame);
    }
    try {
      const playback = video.play();
      if (playback && typeof playback.catch === "function") {
        playback.catch(error => finish(error));
      }
    } catch (error) {
      finish(error);
    }
    checkReady();
  });
}

function requestCameraStream() {
  let settled = false;
  let timeoutId;
  const request = navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "user" } }
  });
  return new Promise((resolve, reject) => {
    timeoutId = window.setTimeout(() => {
      settled = true;
      reject(new Error("Permintaan kamera tidak merespons. Tutup lalu buka kembali aplikasi."));
    }, 15000);
    request.then(stream => {
      if (settled) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(stream);
    }, error => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      reject(error);
    });
  });
}

async function choosePhoto(action) {
  if ((action === "clock_in" && !canClockIn.value) ||
      (action === "clock_out" && !canClockOut.value)) return;
  errorMessage.value = "";
  if (attendanceLocation.value) {
    locationChecking.value = true;
    try {
      assertWithinAttendanceLocation(await getDeviceCoordinates());
    } catch (error) {
      errorMessage.value = error.message;
      locationChecking.value = false;
      return;
    }
    locationChecking.value = false;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    errorMessage.value = "Akses kamera langsung tidak tersedia. Gunakan aplikasi atau browser yang mendukung izin kamera.";
    return;
  }

  photoAction.value = action;
  cameraOpen.value = true;
  cameraStarting.value = true;
  cameraStatus.value = "Meminta akses kamera...";
  errorMessage.value = "";
  try {
    const stream = await requestCameraStream();
    if (!cameraOpen.value) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    cameraStream = stream;
    cameraStatus.value = "Menyiapkan pratinjau kamera...";
    await nextTick();
    if (!cameraVideo.value || !cameraOpen.value) {
      closeCamera();
      return;
    }
    const video = cameraVideo.value;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute("webkit-playsinline", "");
    video.srcObject = stream;
    const activeTrack = cameraStream.getVideoTracks()[0];
    if (!activeTrack || activeTrack.readyState !== "live") {
      cameraStatus.value = "Membuka ulang koneksi kamera...";
      const stream = await requestCameraStream();
      if (!cameraOpen.value) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      cameraStream = stream;
      video.srcObject = stream;
    }
    await playAndWaitForVideoFrame(video);
    cameraPreviewReady.value = true;
    cameraStatus.value = "";
  } catch (error) {
    console.error("Akses kamera absensi gagal:", error);
    closeCamera();
    errorMessage.value = cameraPermissionError(error);
  } finally {
    cameraStarting.value = false;
  }
}

async function captureAttendancePhoto() {
  const action = photoAction.value;
  const video = cameraVideo.value;
  if (!action || !video || !cameraStream) {
    errorMessage.value = "Kamera belum siap. Tutup lalu buka kamera kembali.";
    return;
  }
  if (!cameraPreviewReady.value) {
    errorMessage.value = "Nyalakan pratinjau kamera terlebih dahulu.";
    return;
  }
  if (!video.videoWidth || !video.videoHeight) {
    errorMessage.value = "Kamera belum siap. Tunggu pratinjau muncul lalu coba lagi.";
    return;
  }

  let photoBlob;
  try {
    const originalMaxDimension = Math.max(video.videoWidth, video.videoHeight);
    const maxDimensions = [...new Set(
      ATTENDANCE_PHOTO_MAX_DIMENSIONS.map(maxDimension =>
        Math.min(maxDimension, originalMaxDimension)
      )
    )];
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Perangkat tidak dapat memproses foto kamera.");

    for (const maxDimension of maxDimensions) {
      const scale = maxDimension / originalMaxDimension;
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      context.translate(canvas.width, 0);
      context.scale(-1, 1);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      context.setTransform(1, 0, 0, 1, 0, 0);

      for (const quality of ATTENDANCE_PHOTO_QUALITIES) {
        photoBlob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
        if (!photoBlob) throw new Error("Foto kamera gagal dibuat.");
        if (photoBlob.size <= MAX_PHOTO_SIZE) break;
      }
      if (photoBlob.size <= MAX_PHOTO_SIZE) break;
    }

    if (!photoBlob || photoBlob.size > MAX_PHOTO_SIZE) {
      throw new Error("Foto absensi masih lebih dari 250 KB setelah dikompres. Coba ambil ulang dengan pencahayaan lebih baik.");
    }
  } catch (error) {
    console.error("Gagal mengambil foto kamera absensi:", error);
    errorMessage.value = error.message;
    return;
  }

  clearCapturedPhoto();
  capturedPhoto.value = photoBlob;
  capturedPhotoUrl.value = URL.createObjectURL(photoBlob);
  errorMessage.value = "";
}

async function retakeAttendancePhoto() {
  clearCapturedPhoto();
  errorMessage.value = "";
  await nextTick();

  const video = cameraVideo.value;
  if (!cameraOpen.value || !cameraStream || !video) {
    errorMessage.value = "Pratinjau kamera belum siap. Tutup lalu buka kamera kembali.";
    return;
  }

  try {
    await playAndWaitForVideoFrame(video);
  } catch (error) {
    console.error("Pratinjau kamera absensi gagal dilanjutkan:", error);
    cameraPreviewReady.value = false;
    errorMessage.value = cameraPermissionError(error);
  }
}

async function saveAttendancePhoto(photoBlob, action) {
  const actionLabel = action === "clock_in" ? "Clock In" : "Clock Out";
  if (photoBlob.size > MAX_PHOTO_SIZE) {
    errorMessage.value = "Ukuran foto harus maksimal 250 KB setelah kompresi.";
    return false;
  }
  if (action === "clock_in" && !canClockIn.value) {
    errorMessage.value = "Clock In sudah tercatat atau ada Clock Out yang belum diselesaikan.";
    return false;
  }
  if (action === "clock_out" && !canClockOut.value) {
    errorMessage.value = "Belum ada Clock In yang menunggu Clock Out.";
    return false;
  }

  actionPending.value = action;
  errorMessage.value = "";
  statusMessage.value = "";
  const photoPath = `${props.user.id}/${crypto.randomUUID()}-${action === "clock_in" ? "clock-in" : "clock-out"}.jpg`;
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const coordinates = attendanceLocation.value
      ? await getDeviceCoordinates()
      : { latitude: null, longitude: null };
    if (attendanceLocation.value) assertWithinAttendanceLocation(coordinates);
    const storage = supabase.storage.from(ATTENDANCE_PHOTO_BUCKET);
    const { error: uploadError } = await storage.upload(photoPath, photoBlob, {
      cacheControl: "60",
      contentType: "image/jpeg",
      upsert: false
    });
    if (uploadError) throw uploadError;

    const { data, error } = await supabase.rpc(
      action === "clock_in" ? "attendance_clock_in" : "attendance_clock_out",
      {
        p_photo_path: photoPath,
        p_latitude: coordinates.latitude,
        p_longitude: coordinates.longitude
      }
    );
    if (error) {
      try {
        const { error: cleanupError } = await storage.remove([photoPath]);
        if (cleanupError) console.error("Foto absensi gagal dibersihkan:", cleanupError);
      } catch (cleanupError) {
        console.error("Foto absensi gagal dibersihkan:", cleanupError);
      }
      throw error;
    }
    if (!data) throw new Error("Respons absensi tidak valid.");

    statusMessage.value = `${actionLabel} berhasil dicatat.`;
    await reloadAttendance();
    emit("attendance-updated");
    return true;
  } catch (error) {
    console.error(`${actionLabel} gagal:`, error);
    errorMessage.value = `${actionLabel} gagal dicatat: ${error.message}`;
    return false;
  } finally {
    actionPending.value = "";
  }
}

async function submitCapturedPhoto() {
  if (cameraStarting.value) {
    errorMessage.value = "Tunggu sampai kamera selesai dinyalakan.";
    return;
  }
  if (!capturedPhoto.value) {
    errorMessage.value = "Ambil foto terlebih dahulu sebelum mengirim absensi.";
    return;
  }
  if (!photoAction.value) {
    errorMessage.value = "Jenis absensi tidak dikenali. Tutup kamera lalu coba lagi.";
    return;
  }
  const saved = await saveAttendancePhoto(capturedPhoto.value, photoAction.value);
  if (saved) closeCamera();
}

async function openDetails(record) {
  selectedRecord.value = record;
  detailPhotos.value = [];
  detailError.value = "";
  detailLoading.value = true;
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const photoEntries = [
      ["Clock In", record.clock_in_photo_path],
      ["Clock Out", record.clock_out_photo_path]
    ].filter(([, path]) => path);
    const signedPhotos = await Promise.all(photoEntries.map(async ([label, path]) => {
      const { data, error } = await supabase.storage
        .from(ATTENDANCE_PHOTO_BUCKET)
        .createSignedUrl(path, 60);
      if (error) throw error;
      if (!data?.signedUrl) throw new Error(`Tautan foto ${label} tidak tersedia.`);
      return { label, url: data.signedUrl };
    }));
    detailPhotos.value = signedPhotos;
  } catch (error) {
    console.error("Gagal membuka foto absensi:", error);
    detailError.value = `Foto absensi gagal dibuka: ${error.message}`;
  } finally {
    detailLoading.value = false;
  }
}

function closeDetails() {
  selectedRecord.value = null;
  detailPhotos.value = [];
  detailError.value = "";
}

function startDeleteRecord(record) {
  if (!isAdmin.value || deletePending.value || loadingRecords.value) return;
  deleteError.value = "";
  deletingRecord.value = record;
}

function cancelDeleteRecord() {
  if (deletePending.value) return;
  deletingRecord.value = null;
  deleteError.value = "";
}

async function confirmDeleteRecord() {
  const record = deletingRecord.value;
  if (!record || !isAdmin.value || deletePending.value) return;

  deletePending.value = true;
  deleteError.value = "";
  errorMessage.value = "";
  statusMessage.value = "";
  let attendanceDeleted = false;
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data, error } = await supabase
      .from("attendance_records")
      .delete()
      .eq("id", record.id)
      .select("id");
    if (error) throw error;
    if (!data?.some(item => item.id === record.id)) {
      throw new Error("Riwayat tidak ditemukan atau akun ini tidak memiliki izin menghapus.");
    }

    attendanceDeleted = true;
    records.value = records.value.filter(item => item.id !== record.id);
    if (selectedRecord.value?.id === record.id) closeDetails();
    deletingRecord.value = null;
    await loadCurrentAttendance();
    emit("attendance-updated");

    const photoPaths = [...new Set([
      record.clock_in_photo_path,
      record.clock_out_photo_path
    ].filter(Boolean))];
    if (photoPaths.length) {
      const { error: photoError } = await supabase.storage
        .from(ATTENDANCE_PHOTO_BUCKET)
        .remove(photoPaths);
      if (photoError) {
        console.error("Absensi terhapus, tetapi foto gagal dihapus:", photoError);
        errorMessage.value = `Riwayat absensi terhapus, tetapi foto gagal dihapus: ${photoError.message}`;
        return;
      }
    }

    statusMessage.value =
      `Riwayat absensi ${record.employee_name} tanggal ${formatDate(record.attendance_date)} berhasil dihapus.`;
  } catch (error) {
    console.error("Gagal menghapus riwayat absensi:", error);
    const message = attendanceDeleted
      ? `Riwayat absensi terhapus, tetapi proses pembersihan belum selesai: ${error.message}`
      : `Riwayat absensi gagal dihapus: ${error.message || "Kesalahan tidak diketahui."}`;
    if (attendanceDeleted) {
      deletingRecord.value = null;
      errorMessage.value = message;
    } else {
      deleteError.value = message;
    }
  } finally {
    deletePending.value = false;
  }
}

function onAttendanceLocationUpdated(event) {
  if (event.detail?.table === "attendance_location_settings") {
    void loadAttendanceLocation();
  }
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onAttendanceLocationUpdated);
  void Promise.all([reloadAttendance(), loadAttendanceLocation()]);
  void nextTick(initializeAttendanceMap);
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onAttendanceLocationUpdated);
  closeCamera();
  attendanceMap?.remove();
  attendanceMap = null;
});
</script>

<template>
  <section class="page-section attendance-page">
    <header class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("KEHADIRAN KARYAWAN") }}</p>
        <h1>{{ translate("Absensi") }}</h1>
        <p class="muted">{{ translate("Tanggal dan waktu mengikuti zona Asia/Jakarta.") }}</p>
      </div>
    </header>

    <section v-if="canManageAttendanceLocation" class="card attendance-location-card">
      <div class="attendance-location-toolbar">
        <div class="attendance-location-intro">
          <h2>{{ translate("Lokasi Absensi") }}</h2>
          <p v-if="attendanceLocation">
            {{ translate("Area absen aktif dengan radius") }} {{ attendanceLocation.radius_m }} {{ translate("meter") }}.
            {{ translate("Terakhir diatur") }} {{ formatTimestamp(attendanceLocation.updated_at) }}.
          </p>
          <p v-else-if="!locationLoading && !locationError">
            {{ translate("Titik lokasi belum diatur. Pembatasan lokasi nonaktif untuk semua akun non-Kasir.") }}
          </p>
          <p v-else-if="locationLoading">{{ translate("Memeriksa pengaturan lokasi...") }}</p>
        </div>
        <div class="attendance-location-actions">
          <button
            class="secondary-button"
            type="button"
            :disabled="locationPending || locationLoading || mapLocationChecking"
            @click="setAttendanceLocation"
          >
            {{ locationPending ? translate("Menyimpan...") : translate("Simpan lokasi perangkat saat ini") }}
          </button>
          <button
            v-if="attendanceLocation"
            class="attendance-delete-button"
            type="button"
            :disabled="locationPending || locationLoading"
            @click="clearAttendanceLocation"
          >
            {{ locationPending ? translate("Menyimpan...") : translate("Hapus titik lokasi") }}
          </button>
          <label class="attendance-radius-control">
            {{ translate("Radius absensi") }}
            <select
              v-model.number="attendanceRadiusDraft"
              :disabled="locationPending || locationLoading"
              @change="updateAttendanceMapRadius"
            >
              <option
                v-for="radius in ATTENDANCE_GEOFENCE_RADIUS_OPTIONS"
                :key="radius"
                :value="radius"
              >
                {{ radius }} {{ translate("meter") }}
              </option>
            </select>
          </label>
          <button
            v-if="attendanceLocation && attendanceRadiusDraft !== Number(attendanceLocation.radius_m) && attendanceMapMatchesSavedLocation"
            class="secondary-button"
            type="button"
            :disabled="locationPending || locationLoading"
            @click="saveAttendanceRadius"
          >
            {{ locationPending ? translate("Menyimpan...") : translate("Simpan radius") }}
          </button>
        </div>
      </div>
      <p class="attendance-radius-help">
        {{ translate("Titik dapat dipilih di peta atau memakai lokasi perangkat. Lingkaran menunjukkan radius absensi.") }}
      </p>
      <div class="attendance-map-picker">
        <div>
          <h3>{{ translate("Pilih titik kerja di peta") }}</h3>
          <p>{{ translate("Klik peta atau geser penanda; jika titik berubah, simpan titik dan radius bersama-sama.") }}</p>
        </div>
      </div>
      <div class="attendance-map-frame">
        <div
          ref="attendanceMapElement"
          class="attendance-location-map"
          role="application"
          :aria-label="translate('Peta untuk memilih titik lokasi kerja')"
        ></div>
        <div class="attendance-map-actions">
          <button
            class="attendance-refresh"
            type="button"
            :disabled="mapLocationChecking || locationLoading || locationPending"
            @click="centerAttendanceMapOnDevice"
          >
            {{ mapLocationChecking ? translate("Mencari lokasi...") : translate("Pusatkan ke lokasi perangkat") }}
          </button>
          <button
            class="secondary-button"
            type="button"
            :disabled="!canSaveAttendanceMapLocation"
            @click="saveAttendanceMapLocation"
          >
            {{ locationPending ? translate("Menyimpan...") : translate("Simpan titik pilihan") }}
          </button>
        </div>
        <p v-if="attendanceMapDraft" class="attendance-map-coordinates">
          {{ translate("Titik terpilih:") }} {{ formatMapCoordinates(attendanceMapDraft) }}
        </p>
      </div>
      <p v-if="locationError" class="attendance-error" role="alert">{{ translate(locationError) }}</p>
    </section>

    <section class="card attendance-clock-card">
      <div class="attendance-clock-status">
        <span>{{ translate("Absensi hari ini") }}</span>
        <strong v-if="loadingToday">{{ translate("Memeriksa status...") }}</strong>
        <strong v-else-if="todayError" class="attendance-error">{{ translate("Status belum dapat diperiksa.") }}</strong>
        <strong v-else :class="canClockIn ? 'attendance-absent' : 'attendance-present'">
          {{ attendanceStatusLabel }}
        </strong>
        <small v-if="todayError">{{ translate(todayError) }}</small>
      </div>

      <p v-if="openRecord" class="attendance-pending-note">
        Clock In {{ translate("tanggal") }} {{ formatDate(openRecord.attendance_date) }} {{ translate("masih belum di-Clock Out.") }}
        {{ translate("Selesaikan Clock Out sesi ini sebelum Clock In sesi berikutnya.") }}
      </p>
      <p v-if="!attendanceLocation && !locationLoading && !locationError" class="attendance-pending-note">
        {{ translate("Pembatasan lokasi nonaktif. Semua akun non-Kasir dapat Clock In dan Clock Out dari mana saja.") }}
      </p>
      <p v-else-if="attendanceLocation" class="attendance-location-note">
        {{ translate("Clock In dan Clock Out hanya bisa dilakukan dalam radius") }} {{ attendanceLocation.radius_m }} {{ translate("meter") }} {{ translate("dari lokasi kerja.") }}
      </p>
      <p v-if="locationError && !canManageAttendanceLocation" class="attendance-error" role="alert">
        {{ translate(locationError) }}
      </p>

      <div class="attendance-actions">
        <button
          class="primary-button"
          type="button"
          :disabled="!canClockIn || loadingToday || locationPending"
          @click="choosePhoto('clock_in')"
        >
          {{ locationChecking && !photoAction ? translate("Memeriksa lokasi...") : actionPending === "clock_in" ? translate("Menyimpan...") : "Clock In" }}
        </button>
        <button
          class="secondary-button"
          type="button"
          :disabled="!canClockOut || loadingToday || locationPending"
          @click="choosePhoto('clock_out')"
        >
          {{ locationChecking && !photoAction ? translate("Memeriksa lokasi...") : actionPending === "clock_out" ? translate("Menyimpan...") : "Clock Out" }}
        </button>
        <button class="attendance-refresh" type="button" :disabled="loadingRecords" @click="reloadAttendance">
          {{ loadingRecords ? translate("Memuat...") : translate("Muat ulang") }}
        </button>
      </div>
      <p class="attendance-camera-note">{{ translate("Setiap Clock In dan Clock Out harus memakai foto yang diambil langsung dari kamera. Pemilihan foto dari file atau galeri tidak tersedia.") }}</p>
      <p v-if="openRecord" class="attendance-open-time">
        {{ translate("Clock In aktif:") }} {{ formatTimestamp(openRecord.clock_in_at) }}
      </p>
      <p v-if="statusMessage" class="attendance-success" role="status">{{ translate(statusMessage) }}</p>
      <p v-if="errorMessage" class="attendance-error" role="alert">{{ translate(errorMessage) }}</p>
    </section>

    <section class="card attendance-history-card">
      <div class="attendance-history-heading">
        <div>
          <h2>{{ translate(isAdmin ? "Absensi karyawan" : "Riwayat absensi saya") }}</h2>
          <p class="muted">
            {{ translate(isAdmin ? "Admin dapat melihat waktu dan foto absensi seluruh karyawan." : "Foto detail hanya dapat dilihat oleh kamu dan Admin.") }}
          </p>
        </div>
        <div class="attendance-date-filter">
          <DateRangePicker
            :start-date="startDate"
            :end-date="endDate"
            :loading="loadingRecords"
            @select="handleRecordsDateRange"
          />
        </div>
      </div>

      <p v-if="recordsWarning" class="notice warning" role="status">{{ translate(recordsWarning) }}</p>
      <p v-if="recordsError" class="attendance-error" role="alert">{{ translate(recordsError) }}</p>
      <p v-else-if="loadingRecords" class="muted">{{ translate("Memuat riwayat absensi...") }}</p>
      <div
        v-else
        class="attendance-table-wrap"
        :class="{ 'attendance-table-wrap--scroll': records.length > 10 }"
      >
        <table class="attendance-table">
          <thead>
            <tr>
              <th v-if="isAdmin">{{ translate("Karyawan") }}</th>
              <th>{{ translate("Tanggal") }}</th>
              <th>{{ translate("Sesi") }}</th>
              <th>Clock In</th>
              <th>Clock Out</th>
              <th>{{ translate("Detail") }}</th>
              <th v-if="isAdmin">{{ translate("Aksi") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="record in records" :key="record.id">
              <td v-if="isAdmin">{{ record.employee_name }}</td>
              <td>{{ formatDate(record.attendance_date) }}</td>
              <td>
                {{ translate("Sesi") }} {{ record.session_number || 1 }}
                <small v-if="record.shift_code">{{ translate("Shift") }} {{ record.shift_code }}</small>
              </td>
              <td>{{ formatTimestamp(record.clock_in_at) }}</td>
              <td>{{ record.clock_out_at ? formatTimestamp(record.clock_out_at) : translate("Belum Clock Out") }}</td>
              <td>
                <button class="attendance-detail-button" type="button" @click="openDetails(record)">
                  {{ translate("Lihat foto") }}
                </button>
              </td>
              <td v-if="isAdmin">
                <button
                  class="attendance-delete-button"
                  type="button"
                  :disabled="deletePending || loadingRecords"
                  @click="startDeleteRecord(record)"
                >
                  {{ deletePending && deletingRecord?.id === record.id ? translate("Menghapus...") : translate("Hapus") }}
                </button>
              </td>
            </tr>
            <tr v-if="!records.length">
              <td :colspan="isAdmin ? 6 : 4" class="attendance-empty">
                {{ translate("Tidak ada data absensi pada rentang tanggal ini.") }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <Teleport to="body">
      <div v-if="cameraOpen" class="attendance-modal-backdrop" @click.self="closeCamera">
        <section class="attendance-modal attendance-camera-modal" role="dialog" aria-modal="true" aria-labelledby="attendance-camera-title">
          <header class="attendance-modal-heading">
            <div>
              <h2 id="attendance-camera-title">{{ translate(photoAction === "clock_in" ? "Foto Clock In" : "Foto Clock Out") }}</h2>
              <p>{{ translate("Ambil foto, periksa hasilnya, lalu kirim absensi. Kamu bisa mengambil ulang foto.") }}</p>
            </div>
          </header>
          <p v-if="cameraStatus" class="muted">{{ translate(cameraStatus) }}</p>
          <video
            ref="cameraVideo"
            class="attendance-camera-preview attendance-camera-live"
            v-show="!capturedPhotoUrl"
            autoplay
            playsinline
            muted
            :aria-label="translate('Pratinjau kamera absensi')"
          ></video>
          <img
            v-if="capturedPhotoUrl"
            class="attendance-camera-preview attendance-camera-captured"
            :src="capturedPhotoUrl"
            :alt="translate('Foto absensi yang akan dikirim')"
          />
          <p v-if="errorMessage" class="attendance-error" role="alert">{{ translate(errorMessage) }}</p>
          <div class="attendance-camera-actions">
            <button
              class="primary-button attendance-capture-button"
              type="button"
              :disabled="Boolean(actionPending) || cameraStarting"
              @click="capturedPhoto ? retakeAttendancePhoto() : captureAttendancePhoto()"
            >
              {{ capturedPhoto ? translate("Ambil ulang") : translate("Ambil foto") }}
            </button>
            <button class="attendance-refresh" type="button" @click="closeCamera">{{ translate("Batal") }}</button>
            <button
              class="primary-button"
              type="button"
              :disabled="Boolean(actionPending)"
              @click="submitCapturedPhoto"
            >
              {{ actionPending ? "Menyimpan..." : photoAction === "clock_in" ? "Clock In" : "Clock Out" }}
            </button>
          </div>
        </section>
      </div>
      <div v-if="selectedRecord" class="attendance-modal-backdrop" @click.self="closeDetails">
        <section class="attendance-modal" role="dialog" aria-modal="true" aria-labelledby="attendance-detail-title">
          <header class="attendance-modal-heading">
            <div>
              <h2 id="attendance-detail-title">{{ translate("Detail absensi") }}</h2>
              <p>{{ formatDate(selectedRecord.attendance_date) }}<span v-if="isAdmin"> · {{ selectedRecord.employee_name }}</span></p>
            </div>
            <button type="button" class="attendance-modal-close" :aria-label="translate('Tutup detail')" @click="closeDetails">×</button>
          </header>
          <p v-if="detailLoading" class="muted">{{ translate("Memuat foto dengan akses terbatas...") }}</p>
          <p v-else-if="detailError" class="attendance-error" role="alert">{{ translate(detailError) }}</p>
          <div v-else class="attendance-photo-grid">
            <article v-for="photo in detailPhotos" :key="photo.label" class="attendance-photo-card">
              <h3>{{ photo.label }}</h3>
              <img :src="photo.url" :alt="`${translate('Foto')} ${translate(photo.label)} ${selectedRecord.employee_name}`" />
              <p>{{ photo.label === "Clock In" ? formatTimestamp(selectedRecord.clock_in_at) : formatTimestamp(selectedRecord.clock_out_at) }}</p>
            </article>
          </div>
        </section>
      </div>
      <div v-if="deletingRecord" class="attendance-modal-backdrop" @click.self="cancelDeleteRecord">
        <section
          class="attendance-modal attendance-delete-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="attendance-delete-title"
        >
          <header class="attendance-modal-heading">
            <div>
              <h2 id="attendance-delete-title">{{ translate("Hapus riwayat absensi?") }}</h2>
              <p>{{ deletingRecord.employee_name }} · {{ formatDate(deletingRecord.attendance_date) }}</p>
            </div>
          </header>
          <p>
            {{ translate("Data Clock In/Clock Out dan foto terkait akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.") }}
          </p>
          <p v-if="deleteError" class="attendance-error" role="alert">{{ translate(deleteError) }}</p>
          <div class="attendance-camera-actions">
            <button
              type="button"
              class="attendance-refresh"
              :disabled="deletePending"
              @click="cancelDeleteRecord"
            >
              {{ translate("Batal") }}
            </button>
            <button
              type="button"
              class="attendance-delete-button"
              :disabled="deletePending"
              @click="confirmDeleteRecord"
            >
              {{ deletePending ? translate("Menghapus...") : translate("Hapus permanen") }}
            </button>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.page-section.attendance-page { display: grid; gap: 20px; padding-bottom: 40px; }
.attendance-page > .section-heading { margin-bottom: 0; }
.attendance-clock-card { display: grid; gap: 16px; padding: clamp(16px, 2.4vw, 22px); }
.attendance-location-card { display: grid; gap: 14px; padding: clamp(16px, 2.4vw, 22px); overflow: hidden; }
.attendance-location-toolbar { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 14px; }
.attendance-location-intro { min-width: 220px; flex: 1 1 260px; }
.attendance-location-actions { display: flex; align-items: end; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.attendance-location-card h2 { margin: 0; font-size: 16px; }
.attendance-location-card p { margin: 5px 0 0; color: #6b7b82; font-size: 12px; }
.attendance-location-card > .attendance-error { flex: 1 1 100%; }
.attendance-radius-control { display: grid; min-width: 150px; gap: 5px; color: #53656c; font-size: 12px; font-weight: 700; }
.attendance-radius-control select { min-height: 38px; padding: 7px 10px; border: 1px solid #dfe7e6; border-radius: 9px; background: #fff; color: #172a33; font: inherit; }
.attendance-radius-help { margin: 0 !important; }
.attendance-map-picker { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
.attendance-map-picker h3 { margin: 0; font-size: 14px; }
.attendance-map-picker p, .attendance-map-coordinates { margin: 4px 0 0; color: #6b7b82; font-size: 12px; }
.attendance-map-frame { position: relative; min-width: 0; }
.attendance-map-actions { position: absolute; z-index: 1000; top: 12px; right: 12px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; max-width: calc(100% - 24px); }
.attendance-location-map { z-index: 0; width: 100%; height: 320px; min-height: 260px; border: 1px solid #dfe7e6; border-radius: 14px; background: #eef3f2; }
.attendance-map-coordinates { position: absolute; z-index: 800; bottom: 12px; left: 12px; max-width: calc(100% - 24px); margin: 0; padding: 7px 10px; border: 1px solid #e1e9e9; border-radius: 9px; background: rgb(255 255 255 / 94%); color: #33464d; box-shadow: 0 2px 8px rgb(22 46 39 / 8%); font-variant-numeric: tabular-nums; }
.attendance-location-note { margin: 0; color: #6b7b82; font-size: 12px; }
.attendance-clock-status { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 5px 14px; }
.attendance-clock-status > span { color: #53656c; font-size: 12px; font-weight: 700; }
.attendance-clock-status strong { grid-column: 1 / -1; font-size: clamp(18px, 2.5vw, 22px); }
.attendance-clock-status small { color: #9c3d35; }
.attendance-present { color: #16803c; }
.attendance-absent, .attendance-error { color: #bd3434; }
.attendance-success { margin: 0; color: #16803c; font-weight: 700; }
.attendance-pending-note { margin: 0; padding: 10px 12px; border-radius: 9px; background: #fff5e8; color: #88510b; font-size: 13px; }
.attendance-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; }
.attendance-actions button { min-width: 120px; }
.attendance-actions button:disabled { cursor: not-allowed; opacity: .55; }
.attendance-refresh, .attendance-detail-button { min-height: 38px; padding: 8px 12px; border: 1px solid #dfe7e6; border-radius: 10px; background: #fff; color: #53656c; font: inherit; font-weight: 700; cursor: pointer; }
.attendance-refresh:disabled { cursor: wait; opacity: .65; }
.attendance-camera-note, .attendance-open-time { margin: 0; color: #6b7b82; font-size: 12px; }
.attendance-history-card { display: grid; gap: 0; padding: 0; overflow: hidden; }
.attendance-history-heading { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: clamp(16px, 2.4vw, 22px); border-bottom: 1px solid #e1e9e9; }
.attendance-history-heading h2 { margin: 0; font-size: 18px; }
.attendance-history-heading p { margin: 5px 0 0; }
.attendance-date-filter { display: flex; flex-wrap: wrap; align-items: end; gap: 9px; }
.attendance-date-filter .date-range-picker { width: min(100%, 320px); }
.attendance-table-wrap { overflow-x: auto; }
.attendance-table-wrap--scroll { max-height: 440px; overflow-y: auto; }
.attendance-table { width: 100%; min-width: 640px; border-collapse: collapse; }
.attendance-table th, .attendance-table td { padding: 12px 14px; border-bottom: 1px solid #edf1f0; text-align: left; vertical-align: middle; }
.attendance-table th { position: sticky; top: 0; z-index: 1; background: #f5f2eb; color: #53656c; font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.attendance-table td { color: #33464d; font-size: 13px; }
.attendance-table tbody tr:hover { background: #fbfaf6; }
.attendance-table tbody tr:last-child td { border-bottom: 0; }
.attendance-detail-button { min-height: 34px; padding: 6px 10px; color: #155a4b; }
.attendance-detail-button:hover, .attendance-refresh:hover:not(:disabled) { background: #e8f4f0; color: #145d4d; }
.attendance-delete-button { min-height: 34px; padding: 6px 10px; border: 1px solid #e6c6c3; border-radius: 9px; background: #fff; color: #a3312c; font: inherit; font-weight: 700; cursor: pointer; }
.attendance-delete-button:hover:not(:disabled) { background: #fff1ef; }
.attendance-delete-button:disabled { cursor: wait; opacity: .6; }
.attendance-delete-modal > p { margin: 0 0 14px; color: #53656c; font-size: 13px; line-height: 1.5; }
.attendance-empty { color: #6b7b82 !important; text-align: center !important; }
.attendance-modal-backdrop { position: fixed; z-index: 1100; inset: 0; display: grid; place-items: center; overflow-y: auto; padding: 16px; background: rgb(18 38 41 / 52%); }
.attendance-modal { width: min(100%, 760px); max-height: calc(100dvh - 32px); overflow-y: auto; padding: 18px; border-radius: 14px; background: #fff; box-shadow: 0 18px 54px rgb(0 0 0 / 22%); }
.attendance-modal-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.attendance-modal-heading h2 { margin: 0; font-size: 18px; }
.attendance-modal-heading p { margin: 5px 0 0; color: #6b7b82; font-size: 13px; }
.attendance-modal-close { width: 34px; height: 34px; border: 0; border-radius: 50%; background: #f1f5f4; color: #53656c; font-size: 23px; cursor: pointer; }
.attendance-camera-modal { display: grid; gap: 12px; }
.attendance-camera-preview { width: 100%; max-height: 60dvh; border-radius: 10px; background: #152729; object-fit: cover; }
.attendance-camera-live { transform: scaleX(-1); }
.attendance-camera-captured { object-fit: contain; }
.attendance-camera-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.attendance-camera-actions button { min-height: 40px; }
.attendance-camera-actions button:disabled { cursor: not-allowed; opacity: .55; }
.attendance-photo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
.attendance-photo-card { display: grid; align-content: start; gap: 8px; padding: 12px; border: 1px solid #e1e9e9; border-radius: 10px; }
.attendance-photo-card h3 { margin: 0; font-size: 14px; }
.attendance-photo-card img { width: 100%; max-height: 55dvh; border-radius: 8px; object-fit: contain; background: #f5f8f7; }
.attendance-photo-card p { margin: 0; color: #6b7b82; font-size: 12px; }
@media (max-width: 600px) {
  .attendance-history-heading { align-items: stretch; }
  .attendance-date-filter .date-range-picker { width: 100%; min-width: 0; }
  .attendance-actions button { flex: 1 1 120px; }
  .attendance-clock-status { grid-template-columns: 1fr; }
  .attendance-location-actions { justify-content: stretch; }
  .attendance-location-actions > button { flex: 1 1 140px; }
  .attendance-map-actions { position: static; justify-content: stretch; max-width: none; margin-bottom: 8px; }
  .attendance-map-actions > button { flex: 1 1 140px; }
  .attendance-location-map { height: 280px; }
}
</style>
