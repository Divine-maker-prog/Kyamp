"use strict";

/* =========================================
   KYAMP — REALISTIC CAMPUS NAVIGATION
   ========================================= */

const CAMPUS_CENTER = [0.35000, 32.63000];
const SEARCH_RADIUS_METRES = 1600;
const CAMPUS_MAX_RADIUS_METRES = 1650;
const CAMPUS_BOUNDS = L.latLngBounds(
  [0.3365, 32.6155],
  [0.3635, 32.6455]
);

const STORAGE_KEYS = {
  addedPlaces: "kyamp_added_places_v1",
  savedPlaces: "kyamp_saved_places_v1",
  placeRooms: "kyamp_place_rooms_v1",
  osmCache: "kyamp_osm_cache_v2",
  basemap: "kyamp_basemap_v1"
};

const OSM_CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const ROUTING_URL = "https://valhalla1.openstreetmap.de/route";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

const SUPABASE_URL = "https://sbsnenaeckawllzsjgib.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_kkBTYW0gLPkDrbEHcMiRAA_wLmuP1Es";

const supabaseClient =
  window.supabase &&
  SUPABASE_URL.startsWith("https://") &&
  SUPABASE_ANON_KEY
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null;

async function syncFromSupabase() {
  if (!supabaseClient) return false;

  try {
    const [placesRes, roomsRes] = await Promise.all([
      supabaseClient
        .from("campus_places")
        .select("id, name, category, description, lat, lng, created_at")
        .order("created_at", { ascending: false }),
      supabaseClient
        .from("building_rooms")
        .select("id, place_id, floor, rooms, notes, created_at")
        .order("created_at", { ascending: true })
    ]);

    if (placesRes.error) throw placesRes.error;
    if (roomsRes.error) throw roomsRes.error;

    if (Array.isArray(placesRes.data)) {
      writeStorage(STORAGE_KEYS.addedPlaces, placesRes.data);
    }

    if (Array.isArray(roomsRes.data)) {
      const normalizedRooms = roomsRes.data.map((row) => ({
        id: row.id,
        placeId: row.place_id,
        floor: row.floor,
        rooms: Array.isArray(row.rooms) ? row.rooms : [],
        notes: row.notes || "",
        createdAt: row.created_at
      }));
      writeStorage(STORAGE_KEYS.placeRooms, normalizedRooms);
    }

    return true;
  } catch (err) {
    console.warn("Supabase sync fallback to local cache:", err);
    return false;
  }
}

async function insertPlaceToSupabase(place) {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.from("campus_places").insert([
    {
      id: place.id,
      name: place.name,
      category: place.category,
      description: place.description,
      lat: place.lat,
      lng: place.lng,
      created_at: place.createdAt
    }
  ]);
  if (error) {
    console.warn("Failed to save place to Supabase:", error.message);
    showToast("Saved locally; cloud sync will retry later.");
  }
}

async function deletePlaceFromSupabase(placeId) {
  if (!supabaseClient || !placeId) return;
  const { error } = await supabaseClient
    .from("campus_places")
    .delete()
    .eq("id", placeId);

  if (error) {
    console.warn("Failed to delete place from Supabase:", error.message);
    showToast("Removed locally; could not remove from cloud yet.");
  }
}

async function insertRoomEntryToSupabase(entry) {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.from("building_rooms").insert([
    {
      id: entry.id,
      place_id: entry.placeId,
      floor: entry.floor,
      rooms: entry.rooms,
      notes: entry.notes,
      created_at: entry.createdAt
    }
  ]);
  if (error) {
    console.warn("Failed to save rooms to Supabase:", error.message);
    showToast("Rooms saved locally; cloud sync will retry later.");
  }
}

const CATEGORY_ICONS = {
  Academic: "fa-graduation-cap",
  Food: "fa-utensils",
  Halls: "fa-bed",
  Offices: "fa-building",
  Other: "fa-location-dot"
};

const TRAVEL_MODES = {
  pedestrian: { label: "Walk", icon: "fa-person-walking", speedMps: 1.32, via: "via campus walkways" },
  bicycle: { label: "Cycle", icon: "fa-bicycle", speedMps: 4.1, via: "via campus roads & paths" },
  auto: { label: "Drive", icon: "fa-car", speedMps: 8.3, via: "via campus access roads" }
};

/* 17 verified Kyambogo University campus landmarks */
const CURATED_CAMPUS_PLACES = [
  {
    id: "curated-main-gate",
    name: "Kyambogo University Main Gate (Banda)",
    category: "Offices",
    description: "Primary campus entrance along Kampala-Jinja Highway.",
    lat: 0.34695,
    lng: 32.62812
  },
  {
    id: "curated-western-gate",
    name: "Western Gate (Kireka / Banda Side)",
    category: "Offices",
    description: "Western campus access gate near student hostels.",
    lat: 0.35138,
    lng: 32.62485
  },
  {
    id: "curated-eastern-gate",
    name: "Eastern Gate",
    category: "Offices",
    description: "Eastern campus entry point.",
    lat: 0.35078,
    lng: 32.63665
  },
  {
    id: "curated-senate",
    name: "Senate & Main Administration Building",
    category: "Offices",
    description: "Central administration, Academic Registrar, and Senate offices.",
    lat: 0.35002,
    lng: 32.63055
  },
  {
    id: "curated-barclays-library",
    name: "Barclays Library (Main Library)",
    category: "Academic",
    description: "Central university library and study halls.",
    lat: 0.35075,
    lng: 32.63068
  },
  {
    id: "curated-ctf",
    name: "Central Teaching Facility (CTF)",
    category: "Academic",
    description: "Multi-storey lecture theatres and computer laboratories.",
    lat: 0.35115,
    lng: 32.63168
  },
  {
    id: "curated-clb",
    name: "Central Lecture Block (CLB)",
    category: "Academic",
    description: "Large multi-level lecture block; browse rooms grouped by floor.",
    lat: 0.35074,
    lng: 32.63038,
    floors: [
      { floor: "Ground Floor", rooms: ["CLB G01", "CLB G02"] },
      { floor: "First Floor", rooms: ["CLB 101", "CLB 102", "CLB 103"] }
    ]
  },
  {
    id: "curated-faculty-science",
    name: "Faculty of Science & Department of Computer Science",
    category: "Academic",
    description: "Science laboratories, computing labs, and lecture rooms.",
    lat: 0.35042,
    lng: 32.62902,
    floors: [
      { floor: "Second Floor", rooms: ["S2.39", "S2.40"] }
    ]
  },
  {
    id: "curated-faculty-engineering",
    name: "Faculty of Engineering",
    category: "Academic",
    description: "Engineering workshops, drawing rooms, and lecture blocks.",
    lat: 0.34862,
    lng: 32.63188
  },
  {
    id: "curated-west-end-dining",
    name: "West End Dining & Cafeteria",
    category: "Food",
    description: "Student dining hall and nearby food stalls.",
    lat: 0.35156,
    lng: 32.62748
  },
  {
    id: "curated-kulubya-hall",
    name: "Kulubya Hall",
    category: "Halls",
    description: "On-campus student hall of residence.",
    lat: 0.35186,
    lng: 32.62842
  },
  {
    id: "curated-mandela-hall",
    name: "Mandela Hall",
    category: "Halls",
    description: "On-campus student hall of residence.",
    lat: 0.35232,
    lng: 32.62992
  },
  {
    id: "curated-nanziri-hall",
    name: "Nanziri Hall",
    category: "Halls",
    description: "On-campus female student hall of residence.",
    lat: 0.34906,
    lng: 32.62852
  },
  {
    id: "curated-north-hall",
    name: "North Hall",
    category: "Halls",
    description: "On-campus student hall of residence.",
    lat: 0.35262,
    lng: 32.63125
  },
  {
    id: "curated-pearl-hall",
    name: "Pearl Hall",
    category: "Halls",
    description: "On-campus female student hall of residence.",
    lat: 0.35136,
    lng: 32.63335
  },
  {
    id: "curated-medical-center",
    name: "Kyambogo University Medical Centre",
    category: "Other",
    description: "Campus student health clinic and outpatient care.",
    lat: 0.34832,
    lng: 32.62942
  },
  {
    id: "curated-sports-complex",
    name: "University Cricket Oval & Sports Grounds",
    category: "Other",
    description: "Main university pitch, athletics track, and sports courts.",
    lat: 0.34782,
    lng: 32.63045
  }
];

/* =========================================
   APPLICATION STATE
   ========================================= */

let allPlaces = [];
let markersById = new Map();
let selectedPlace = null;
let activeCategory = "All";
let searchTerm = "";
let activeTravelMode = "pedestrian";

let mapPickMode = null;
let pendingCoordinates = null;
let pendingCoordinatesMarker = null;

let currentLocation = null;
let currentLocationMarker = null;
let accuracyCircle = null;
let deviceHeading = null;
let smoothedPosition = null;
let liveAnimationFrameId = null;

let customRouteOrigin = null;

let routeLayerGroup = null;
let routeCasingLayer = null;
let routeMainLayer = null;
let routeDashLayer = null;
let completedRouteLayer = null;
let routeOriginPin = null;
let routeDestPin = null;
let routeEtaTooltip = null;

let routeData = null;
let navigationWatchId = null;
let navigationActive = false;
let routeRequestId = 0;
let lastNavigationPosition = null;
let offRouteCounter = 0;
let isRerouting = false;
let toastTimeout = null;

/* =========================================
   DOM & GEOMETRY HELPERS
   ========================================= */

const $ = (selector) => document.querySelector(selector);

function showElement(element, show = true) {
  if (!element) return;
  element.classList.toggle("hidden", !show);
}

function isMobileViewport() {
  return window.innerWidth <= 680;
}

function setActiveMobileNav(action) {
  document.querySelectorAll(".mobile-nav-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.mobileAction === action);
  });
}

function collapseExploreForRoute() {
  hideMobileSearchSuggestions();
  showElement($("#explorePanel"), false);
  showElement($(".panel-tabs"), false);
  $(".sidebar")?.classList.add("route-active");
  if (isMobileViewport()) {
    $(".sidebar")?.classList.add("mobile-open");
    setActiveMobileNav("route");
  }
  if ($(".sidebar")) {
    $(".sidebar").scrollTop = 0;
  }
}

function restoreExploreAfterRoute() {
  $(".sidebar")?.classList.remove("route-active");
  showElement($(".panel-tabs"), true);
  const addVisible = !$("#addPanel")?.classList.contains("hidden");
  showElement($("#explorePanel"), !addVisible);
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add("visible");

  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.classList.remove("visible");
  }, 3500);
}

function setMapStatus(message, isOffline = false) {
  $("#mapStatus").textContent = message;
  const dot = $("#mapLiveDot");
  if (dot) dot.classList.toggle("offline", isOffline);
}

function formatDistance(metres) {
  if (!Number.isFinite(metres)) return "—";
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(2)} km`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "—";

  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return remainingMinutes
    ? `${hours} hr ${remainingMinutes} min`
    : `${hours} hr`;
}

function makeId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `custom-${window.crypto.randomUUID()}`;
  }
  return `custom-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function haversineDistance(pointA, pointB) {
  const earthRadius = 6371000;
  const toRadians = (degrees) => (degrees * Math.PI) / 180;

  const lat1 = toRadians(pointA.lat);
  const lat2 = toRadians(pointB.lat);
  const deltaLat = toRadians(pointB.lat - pointA.lat);
  const deltaLng = toRadians(pointB.lng - pointA.lng);

  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) *
    Math.sin(deltaLng / 2) ** 2;

  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearing(fromPoint, toPoint) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const lat1 = toRad(fromPoint.lat);
  const lat2 = toRad(toPoint.lat);
  const dLon = toRad(toPoint.lng - fromPoint.lng);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function projectPointToSegment(point, segStart, segEnd) {
  const cosLat = Math.cos((point.lat * Math.PI) / 180);
  const metresPerDegLat = 111320;
  const metresPerDegLng = 111320 * cosLat;

  const px = (point.lng - segStart.lng) * metresPerDegLng;
  const py = (point.lat - segStart.lat) * metresPerDegLat;
  const vx = (segEnd.lng - segStart.lng) * metresPerDegLng;
  const vy = (segEnd.lat - segStart.lat) * metresPerDegLat;

  const segLenSq = vx * vx + vy * vy;
  let t = 0;
  if (segLenSq > 0) {
    t = Math.max(0, Math.min(1, (px * vx + py * vy) / segLenSq));
  }

  const projX = t * vx;
  const projY = t * vy;
  const dx = px - projX;
  const dy = py - projY;

  return {
    distance: Math.hypot(dx, dy),
    t,
    snappedLat: segStart.lat + projY / metresPerDegLat,
    snappedLng: segStart.lng + projX / metresPerDegLng
  };
}

function findNearestLandmark(lat, lng, excludeId = null) {
  let closest = null;
  for (const place of allPlaces) {
    if (excludeId && place.id === excludeId) continue;
    const dist = haversineDistance({ lat, lng }, place);
    if (!closest || dist < closest.distance) {
      closest = { place, distance: dist };
    }
  }
  return closest;
}

function getReferencePoint() {
  if (currentLocation) {
    return { lat: currentLocation.lat, lng: currentLocation.lng, label: "you" };
  }
  return { lat: CAMPUS_CENTER[0], lng: CAMPUS_CENTER[1], label: "campus center" };
}

/* =========================================
   BUILDING FLOORS & LECTURE ROOMS
   ========================================= */

function getStoredRoomEntries() {
  return readStorage(STORAGE_KEYS.placeRooms, []).filter(
    (entry) =>
      entry &&
      typeof entry.placeId === "string" &&
      typeof entry.floor === "string" &&
      Array.isArray(entry.rooms)
  );
}

function mergeFloors(baseFloors = [], extraEntries = []) {
  const floorMap = new Map();

  const addFloorRooms = (floorName, roomList) => {
    const cleanFloor = String(floorName || "General").trim() || "General";
    const key = cleanFloor.toLowerCase();
    if (!floorMap.has(key)) {
      floorMap.set(key, { floor: cleanFloor, rooms: [] });
    }
    const bucket = floorMap.get(key);
    for (const r of roomList || []) {
      const cleanRoom = String(r || "").trim();
      if (!cleanRoom) continue;
      if (!bucket.rooms.some((existing) => existing.toLowerCase() === cleanRoom.toLowerCase())) {
        bucket.rooms.push(cleanRoom);
      }
    }
  };

  for (const f of baseFloors || []) {
    addFloorRooms(f.floor, f.rooms);
  }

  for (const entry of extraEntries || []) {
    addFloorRooms(entry.floor, entry.rooms);
  }

  return Array.from(floorMap.values()).filter((f) => f.rooms.length > 0);
}

function findMatchingRooms(place, rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q || !Array.isArray(place.floors)) return [];

  const matches = [];
  for (const floorObj of place.floors) {
    for (const room of floorObj.rooms || []) {
      if (
        room.toLowerCase().includes(q) ||
        floorObj.floor.toLowerCase().includes(q)
      ) {
        matches.push({ floor: floorObj.floor, room });
      }
    }
  }
  return matches;
}

function populateBuildingSelect() {
  const select = $("#roomBuildingSelect");
  if (!select) return;

  const previousValue = select.value;
  const buildings = [...allPlaces].sort((a, b) => a.name.localeCompare(b.name));

  select.innerHTML = buildings
    .map(
      (b) => `<option value="${escapeHTML(b.id)}">${escapeHTML(b.name)}</option>`
    )
    .join("");

  if (previousValue && buildings.some((b) => b.id === previousValue)) {
    select.value = previousValue;
  } else {
    const clb = buildings.find((b) => b.id === "curated-clb");
    if (clb) select.value = clb.id;
  }
}

function setAddPanelMode(mode = "place") {
  const isRoom = mode === "room";

  $("#modeNewPlaceBtn")?.classList.toggle("active", !isRoom);
  $("#modeAddRoomBtn")?.classList.toggle("active", isRoom);

  showElement($("#newPlaceNotice"), !isRoom);
  showElement($("#addRoomNotice"), isRoom);
  showElement($("#addPlaceForm"), !isRoom);
  showElement($("#addRoomForm"), isRoom);

  if (isRoom) {
    setMapPickMode(null);
    populateBuildingSelect();
    $("#roomFloorInput")?.focus();
  }
}

function saveRoomToBuilding(event) {
  event.preventDefault();

  const buildingId = $("#roomBuildingSelect")?.value;
  const floorInput = $("#roomFloorInput")?.value.trim();
  const roomsRaw = $("#roomCodesInput")?.value.trim();
  const notesInput = $("#roomNotesInput")?.value.trim();

  if (!buildingId) {
    showToast("Select a building first.");
    return;
  }

  if (!floorInput) {
    showToast("Enter the floor or level name.");
    $("#roomFloorInput")?.focus();
    return;
  }

  const roomList = roomsRaw
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);

  if (roomList.length === 0) {
    showToast("Enter at least one room code (for example S2.39).");
    $("#roomCodesInput")?.focus();
    return;
  }

  const targetBuilding = allPlaces.find((p) => p.id === buildingId);
  if (!targetBuilding) {
    showToast("Selected building was not found.");
    return;
  }

  const storedEntries = getStoredRoomEntries();
  storedEntries.push({
    id: makeId(),
    placeId: buildingId,
    floor: floorInput,
    rooms: roomList,
    notes: notesInput || "",
    createdAt: new Date().toISOString()
  });

  if (!writeStorage(STORAGE_KEYS.placeRooms, storedEntries)) return;
  const newEntry = storedEntries[storedEntries.length - 1];
  insertRoomEntryToSupabase(newEntry);

  $("#addRoomForm")?.reset();
  populateBuildingSelect();
  refreshPlacesView();

  const updatedBuilding = allPlaces.find((p) => p.id === buildingId);
  if (updatedBuilding) {
    selectPlace(updatedBuilding, true);
  }

  $("#addPanel")?.classList.add("hidden");
  $("#explorePanel")?.classList.remove("hidden");
  document.querySelectorAll(".panel-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.panel === "explorePanel");
  });

  showToast(`Saved ${roomList.length} room(s) under ${targetBuilding.name}.`);
}

function renderDestinationRooms(place, highlightQuery = "") {
  const section = $("#destinationRoomsSection");
  if (!section) return;

  const floors = Array.isArray(place?.floors) ? place.floors : [];
  if (floors.length === 0) {
    section.innerHTML = "";
    showElement(section, false);
    return;
  }

  const q = String(highlightQuery || "").trim().toLowerCase();
  const totalRooms = floors.reduce((sum, f) => sum + (f.rooms?.length || 0), 0);

  section.innerHTML = `
    <div class="rooms-section-title">
      <span><i class="fa-solid fa-layer-group"></i> Floors &amp; Rooms</span>
      <span>${totalRooms} room${totalRooms === 1 ? "" : "s"}</span>
    </div>
    ${floors
      .map(
        (floorObj) => `
          <div class="rooms-floor-group">
            <div class="rooms-floor-label">${escapeHTML(floorObj.floor)}</div>
            <div class="rooms-chips-wrap">
              ${(floorObj.rooms || [])
                .map((roomCode) => {
                  const isMatch = q && roomCode.toLowerCase().includes(q);
                  return `<span class="room-chip${isMatch ? " room-match" : ""}">${escapeHTML(roomCode)}</span>`;
                })
                .join("")}
            </div>
          </div>
        `
      )
      .join("")}
  `;

  showElement(section, true);
}

/* =========================================
   MOBILE SEARCH SUGGESTIONS
   ========================================= */

function hideMobileSearchSuggestions() {
  const box = $("#mobileSearchSuggestions");
  const welcome = $("#welcomeHeader");
  if (box) {
    box.innerHTML = "";
    showElement(box, false);
  }
  if (welcome) {
    showElement(welcome, true);
  }
}

function renderMobileSearchSuggestions(matches) {
  const box = $("#mobileSearchSuggestions");
  const welcome = $("#welcomeHeader");
  if (!box || !welcome) return;

  const query = searchTerm.trim();
  if (!isMobileViewport() || !query) {
    hideMobileSearchSuggestions();
    return;
  }

  $("#explorePanel")?.classList.remove("hidden");
  $("#addPanel")?.classList.add("hidden");
  document.querySelectorAll(".panel-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.panel === "explorePanel");
  });
  $(".sidebar")?.classList.add("mobile-open");

  showElement(welcome, false);
  showElement(box, true);

  if (matches.length === 0) {
    box.innerHTML = `
      <div class="mobile-suggestions-header">
        <span>Suggestions</span>
        <span>0 matches</span>
      </div>
      <div class="empty-state">No matching places or rooms for "${escapeHTML(query)}".</div>
    `;
    return;
  }

  const topMatches = matches.slice(0, 5);
  box.innerHTML = `
    <div class="mobile-suggestions-header">
      <span>Suggestions</span>
      <span>${matches.length} found</span>
    </div>
    ${topMatches
      .map((place) => {
        const iconClass = CATEGORY_ICONS[place.category] || CATEGORY_ICONS.Other;
        const roomHint =
          place.matchedRooms && place.matchedRooms.length > 0
            ? `Room: ${place.matchedRooms
                .slice(0, 2)
                .map((m) => `${m.room} (${m.floor})`)
                .join(", ")}`
            : `${place.category} · ${formatDistance(place.distanceFromRef)}`;

        return `
          <button class="mobile-suggestion-item" type="button" data-suggestion-id="${escapeHTML(place.id)}">
            <span class="mobile-suggestion-icon">
              <i class="fa-solid ${iconClass}"></i>
            </span>
            <span class="mobile-suggestion-copy">
              <strong>${escapeHTML(place.name)}</strong>
              <small>${escapeHTML(roomHint)}</small>
            </span>
          </button>
        `;
      })
      .join("")}
  `;
}

/* =========================================
   BROWSER STORAGE & CACHING
   ========================================= */

function readStorage(key, fallback = []) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    console.warn(`Could not read ${key}:`, error);
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Could not save ${key}:`, error);
    showToast("Could not save data in this browser. Check browser storage settings.");
    return false;
  }
}

function getAddedPlaces() {
  return readStorage(STORAGE_KEYS.addedPlaces, []).filter(
    (place) =>
      place &&
      typeof place.id === "string" &&
      typeof place.name === "string" &&
      Number.isFinite(Number(place.lat)) &&
      Number.isFinite(Number(place.lng))
  );
}

function getSavedPlaceIds() {
  return readStorage(STORAGE_KEYS.savedPlaces, []);
}

function isPlaceSaved(placeId) {
  return getSavedPlaceIds().includes(placeId);
}

function readOsmCache() {
  const cached = readStorage(STORAGE_KEYS.osmCache, null);
  if (!cached || !Array.isArray(cached.places) || !Number.isFinite(cached.timestamp)) {
    return null;
  }
  return cached;
}

function writeOsmCache(places) {
  writeStorage(STORAGE_KEYS.osmCache, {
    timestamp: Date.now(),
    places
  });
}

/* =========================================
   MAP & REALISTIC BASEMAP INITIALIZATION
   ========================================= */

const map = L.map("map", {
  zoomControl: false,
  attributionControl: false,
  maxZoom: 19,
  maxBounds: CAMPUS_BOUNDS.pad(0.65),
  maxBoundsViscosity: 0.7
}).setView(CAMPUS_CENTER, 17);

L.control.zoom({ position: "bottomleft" }).addTo(map);

const satelliteImagery = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    maxNativeZoom: 19
  }
);

const satelliteLabelsOverlay = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    maxNativeZoom: 19
  }
);

const realisticHybridGroup = L.layerGroup([satelliteImagery, satelliteLabelsOverlay]);

const modernStreetsLayer = L.tileLayer(
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  {
    maxZoom: 19,
    maxNativeZoom: 19
  }
);

const terrainLayer = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    maxNativeZoom: 19
  }
);

const BASEMAPS = {
  realistic: realisticHybridGroup,
  streets: modernStreetsLayer,
  hybrid3d: terrainLayer
};

let currentBasemapKey = readStorage(STORAGE_KEYS.basemap, "realistic");
if (!BASEMAPS[currentBasemapKey]) currentBasemapKey = "realistic";

function setBasemap(key) {
  if (!BASEMAPS[key]) return;
  Object.values(BASEMAPS).forEach((layer) => {
    if (map.hasLayer(layer)) map.removeLayer(layer);
  });
  BASEMAPS[key].addTo(map);
  currentBasemapKey = key;
  writeStorage(STORAGE_KEYS.basemap, key);

  document.querySelectorAll(".layer-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.basemap === key);
  });
}

setBasemap(currentBasemapKey);

L.circle(CAMPUS_CENTER, {
  radius: CAMPUS_MAX_RADIUS_METRES,
  color: "#ffffff",
  weight: 1.5,
  dashArray: "6 6",
  fillColor: "#0b6b4f",
  fillOpacity: 0.02,
  interactive: false
}).addTo(map);

const placeMarkersLayer = L.layerGroup().addTo(map);
routeLayerGroup = L.layerGroup().addTo(map);

function createPlaceIcon(category, userAdded = false, isSelected = false) {
  const iconClass = CATEGORY_ICONS[category] || CATEGORY_ICONS.Other;
  const addedClass = userAdded ? " user-added" : "";
  const selectedClass = isSelected ? " selected-marker" : "";

  return L.divIcon({
    className: "",
    html: `<div class="kyamp-marker${addedClass}${selectedClass}">
             <i class="fa-solid ${iconClass}"></i>
           </div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 31],
    popupAnchor: [0, -29]
  });
}

function createUserLocationIcon(heading = null) {
  const coneHtml = Number.isFinite(heading)
    ? `<div class="user-heading-cone" style="transform: translateX(-50%) rotate(${Math.round(heading)}deg);"></div>`
    : "";

  return L.divIcon({
    className: "",
    html: `<div class="user-location-wrap">
             ${coneHtml}
             <div class="user-location-marker"></div>
           </div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13]
  });
}

function createGmapsOriginIcon() {
  return L.divIcon({
    className: "",
    html: '<div class="gmaps-origin-dot"></div>',
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });
}

function createGmapsDestIcon() {
  return L.divIcon({
    className: "",
    html: '<div class="gmaps-dest-pin"><span></span></div>',
    iconSize: [36, 36],
    iconAnchor: [18, 34],
    popupAnchor: [0, -32]
  });
}

/* =========================================
   PLACE CATEGORIES & DEDUPLICATION
   ========================================= */

function normalizeCategory(category) {
  const allowed = ["Academic", "Food", "Halls", "Offices", "Other"];
  return allowed.includes(category) ? category : "Other";
}

function inferCategory(tags = {}) {
  const amenity = (tags.amenity || "").toLowerCase();
  const building = (tags.building || "").toLowerCase();
  const leisure = (tags.leisure || "").toLowerCase();
  const shop = (tags.shop || "").toLowerCase();
  const tourism = (tags.tourism || "").toLowerCase();
  const office = (tags.office || "").toLowerCase();
  const combinedText = `${amenity} ${building} ${tags.name || ""}`.toLowerCase();

  if (/university|college|school|library|classroom|lecture|laboratory|faculty|department|ctf|ict/.test(combinedText)) {
    return "Academic";
  }

  if (
    /restaurant|cafe|fast_food|food_court|canteen|marketplace|dining/.test(combinedText) ||
    shop === "bakery"
  ) {
    return "Food";
  }

  if (
    /dormitory|residential|hostel|hall/.test(combinedText) ||
    tourism === "hostel" ||
    amenity === "student_accommodation"
  ) {
    return "Halls";
  }

  if (
    office ||
    /administrative|government|senate|registrar|bursar|gate/.test(combinedText) ||
    /office/.test(building)
  ) {
    return "Offices";
  }

  if (leisure || shop || tourism) {
    return "Other";
  }

  return "Other";
}

function normalizePlaceName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function deduplicatePlaces(places) {
  const unique = [];

  for (const candidate of places) {
    const normCandidate = normalizePlaceName(candidate.name);
    if (!normCandidate) continue;

    const distFromCenter = haversineDistance(
      { lat: CAMPUS_CENTER[0], lng: CAMPUS_CENTER[1] },
      candidate
    );
    if (!candidate.userAdded && distFromCenter > CAMPUS_MAX_RADIUS_METRES) {
      continue;
    }

    const existingIndex = unique.findIndex((existing) => {
      const dist = haversineDistance(existing, candidate);
      const normExisting = normalizePlaceName(existing.name);
      const sameName =
        normExisting === normCandidate ||
        (dist < 45 && (normExisting.includes(normCandidate) || normCandidate.includes(normExisting)));
      return sameName && dist < 85;
    });

    if (existingIndex === -1) {
      unique.push(candidate);
    } else {
      const priority = { local: 3, curated: 2, osm: 1 };
      if ((priority[candidate.source] || 0) > (priority[unique[existingIndex].source] || 0)) {
        unique[existingIndex] = candidate;
      }
    }
  }

  return unique;
}

/* =========================================
   LOAD PLACES (CURATED + CACHE + OVERPASS)
   ========================================= */

async function fetchFromOverpass(query) {
  let lastError = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal
      });

      clearTimeout(timer);
      if (!response.ok) {
        throw new Error(`Overpass HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
    }
  }

  throw lastError || new Error("All Overpass mirrors failed.");
}

async function loadOpenStreetMapPlaces() {
  const [lat, lng] = CAMPUS_CENTER;

  const query = `
    [out:json][timeout:18];
    (
      node(around:${SEARCH_RADIUS_METRES},${lat},${lng})["name"];
      way(around:${SEARCH_RADIUS_METRES},${lat},${lng})["name"];
      relation(around:${SEARCH_RADIUS_METRES},${lat},${lng})["name"];
    );
    out center tags;
  `;

  const data = await fetchFromOverpass(query);

  return (data.elements || [])
    .filter((element) => element.tags && element.tags.name)
    .map((element) => {
      const latValue = element.lat ?? element.center?.lat;
      const lngValue = element.lon ?? element.center?.lon;

      if (!Number.isFinite(latValue) || !Number.isFinite(lngValue)) {
        return null;
      }

      return {
        id: `osm-${element.type}-${element.id}`,
        name: element.tags.name,
        category: inferCategory(element.tags),
        description:
          element.tags.description ||
          element.tags["addr:street"] ||
          "Mapped campus place.",
        lat: Number(latValue),
        lng: Number(lngValue),
        source: "osm",
        userAdded: false
      };
    })
    .filter(Boolean);
}

function buildCombinedPlaces(osmPlaces = []) {
  const roomEntries = getStoredRoomEntries();

  const curated = CURATED_CAMPUS_PLACES.map((place) => ({
    ...place,
    category: normalizeCategory(place.category),
    floors: mergeFloors(
      place.floors,
      roomEntries.filter((entry) => entry.placeId === place.id)
    ),
    source: "curated",
    userAdded: false
  }));

  const added = getAddedPlaces().map((place) => ({
    ...place,
    category: normalizeCategory(place.category),
    lat: Number(place.lat),
    lng: Number(place.lng),
    floors: mergeFloors(
      place.floors,
      roomEntries.filter((entry) => entry.placeId === place.id)
    ),
    source: "local",
    userAdded: true
  }));

  const osmMapped = osmPlaces.map((place) => ({
    ...place,
    floors: mergeFloors(
      place.floors,
      roomEntries.filter((entry) => entry.placeId === place.id)
    )
  }));

  return deduplicatePlaces([...added, ...curated, ...osmMapped]);
}

function renderPlaces() {
  const list = $("#placesList");
  const query = searchTerm.trim().toLowerCase();
  const savedIds = new Set(getSavedPlaceIds());
  const refPoint = getReferencePoint();

  $("#resultsSortLabel").textContent = currentLocation
    ? "Places (Nearest to you)"
    : "Places (Nearest to center)";

  const enriched = allPlaces.map((place) => ({
    ...place,
    distanceFromRef: haversineDistance(refPoint, place),
    isSaved: savedIds.has(place.id)
  }));

  const filtered = enriched
    .filter((place) => {
      const categoryMatches =
        activeCategory === "All"
          ? true
          : activeCategory === "Saved"
            ? place.isSaved || place.userAdded
            : place.category === activeCategory;

      const roomMatches = query ? findMatchingRooms(place, query) : [];
      const searchMatches =
        !query ||
        place.name.toLowerCase().includes(query) ||
        (place.description || "").toLowerCase().includes(query) ||
        place.category.toLowerCase().includes(query) ||
        roomMatches.length > 0;

      return categoryMatches && searchMatches;
    })
    .map((place) => ({
      ...place,
      matchedRooms: query ? findMatchingRooms(place, query) : []
    }))
    .sort((a, b) => a.distanceFromRef - b.distanceFromRef);

  $("#placeCount").textContent = filtered.length;

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        No matching places found.<br>
        Try another search or add a missing place.
      </div>
    `;
  } else {
    list.innerHTML = filtered
      .map((place) => {
        const iconClass = CATEGORY_ICONS[place.category] || CATEGORY_ICONS.Other;
        const selectedClass = selectedPlace?.id === place.id ? " selected" : "";
        const distLabel = formatDistance(place.distanceFromRef);

        return `
          <button class="place-item${selectedClass}"
                  type="button"
                  data-place-id="${escapeHTML(place.id)}">
            <span class="place-item-icon">
              <i class="fa-solid ${iconClass}"></i>
            </span>
            <span class="place-item-copy">
              <span class="place-item-header">
                <strong>${escapeHTML(place.name)}</strong>
                <span class="place-distance-tag">${escapeHTML(distLabel)}</span>
              </span>
              <small>${escapeHTML(place.category)} · ${escapeHTML(
                place.description || "No description provided."
              )}</small>
              ${
                place.matchedRooms && place.matchedRooms.length > 0
                  ? `<span class="room-match-tag">Room: ${escapeHTML(
                      place.matchedRooms
                        .slice(0, 3)
                        .map((m) => `${m.room} (${m.floor})`)
                        .join(", ")
                    )}</span>`
                  : ""
              }
              ${
                place.userAdded || place.isSaved
                  ? `<span class="place-badges-row">
                       ${place.userAdded ? '<span class="added-label">ADDED BY YOU</span>' : ""}
                       ${place.isSaved ? '<span class="saved-label">SAVED</span>' : ""}
                     </span>`
                  : ""
              }
            </span>
          </button>
        `;
      })
      .join("");
  }

  renderMobileSearchSuggestions(filtered);
  renderMarkers(filtered);
}

function renderMarkers(visiblePlaces = allPlaces) {
  placeMarkersLayer.clearLayers();
  markersById.clear();

  visiblePlaces.forEach((place) => {
    const isSelected = selectedPlace?.id === place.id;
    if (routeData && routeData.destination?.id === place.id) return;

    const marker = L.marker([place.lat, place.lng], {
      icon: createPlaceIcon(place.category, place.userAdded, isSelected),
      title: place.name,
      keyboard: true,
      zIndexOffset: isSelected ? 500 : 0
    });

    const distText = currentLocation
      ? ` · ${formatDistance(haversineDistance(currentLocation, place))} away`
      : "";

    marker.bindPopup(
      `<strong>${escapeHTML(place.name)}</strong><br>${escapeHTML(place.category)}${escapeHTML(distText)}`
    );

    marker.on("click", () => selectPlace(place, false));

    marker.addTo(placeMarkersLayer);
    markersById.set(place.id, marker);
  });
}

function refreshPlacesView() {
  const existingOsm = allPlaces.filter((place) => place.source === "osm");
  allPlaces = buildCombinedPlaces(existingOsm);
  renderPlaces();

  setMapStatus(
    `${allPlaces.length} campus place${allPlaces.length === 1 ? "" : "s"} mapped`,
    false
  );
}

async function loadPlaces(forceRefresh = false) {
  setMapStatus("Loading campus places...");

  const cached = readOsmCache();
  const initialOsm = cached ? cached.places : [];
  allPlaces = buildCombinedPlaces(initialOsm);
  renderPlaces();

  const synced = await syncFromSupabase();
  if (synced) {
    allPlaces = buildCombinedPlaces(initialOsm);
    renderPlaces();
  }

  const cacheIsFresh =
    !forceRefresh && cached && Date.now() - cached.timestamp < OSM_CACHE_TTL_MS;

  if (cacheIsFresh && cached.places.length > 0) {
    setMapStatus(`${allPlaces.length} campus places ready`, false);
    return;
  }

  try {
    const osmPlaces = await loadOpenStreetMapPlaces();
    writeOsmCache(osmPlaces);
    allPlaces = buildCombinedPlaces(osmPlaces);
    renderPlaces();
    setMapStatus(`${allPlaces.length} campus places ready`, false);
  } catch (error) {
    console.warn("Overpass unavailable, using curated + cached places:", error);
    setMapStatus(
      `${allPlaces.length} verified campus places (offline mode)`,
      true
    );
  }
}

/* =========================================
   SELECT A PLACE
   ========================================= */

function updateDestinationCardDistance() {
  if (!selectedPlace) return;
  const badge = $("#destinationDistanceBadge");
  if (!badge) return;

  if (currentLocation) {
    const dist = haversineDistance(currentLocation, selectedPlace);
    const estMins = Math.max(1, Math.round(dist / 78));
    badge.textContent = `${formatDistance(dist)} (~${estMins} min walk)`;
    showElement(badge, true);
  } else {
    showElement(badge, false);
  }
}

function selectPlace(place, zoom = true) {
  if (!place) return;

  selectedPlace = place;

  $("#destinationName").textContent = place.name;
  $("#destinationCategory").textContent = place.category;
  $("#destinationDescription").textContent =
    place.description || "No description provided.";
  $("#destinationCoordinates").textContent =
    `${Number(place.lat).toFixed(6)}, ${Number(place.lng).toFixed(6)}`;
  renderDestinationRooms(place, searchTerm);

  updateDestinationCardDistance();
  showElement($("#destinationCard"), true);
  showElement($("#deletePlaceBtn"), Boolean(place.userAdded));

  const saved = isPlaceSaved(place.id);
  $("#savePlaceBtn").innerHTML = saved
    ? '<i class="fa-solid fa-bookmark"></i> Remove from saved'
    : '<i class="fa-regular fa-bookmark"></i> Save place';

  showElement($("#savePlaceBtn"), !place.userAdded);

  renderPlaces();
  hideMobileSearchSuggestions();

  if (zoom) {
    map.flyTo([place.lat, place.lng], Math.max(map.getZoom(), 18), {
      duration: 0.55
    });
  }
}

/* =========================================
   ADD A MISSING PLACE & MAP PICKING
   ========================================= */

function updateCoordinateDisplay() {
  const values = $("#coordinateValues");
  const status = $("#coordinateStatus");
  const contextEl = $("#selectedContext");
  const warningEl = $("#coordinateWarning");

  if (!pendingCoordinates) {
    showElement(values, false);
    showElement(warningEl, false);
    status.textContent = "No location selected yet.";
    return;
  }

  $("#selectedLat").textContent = pendingCoordinates.lat.toFixed(6);
  $("#selectedLng").textContent = pendingCoordinates.lng.toFixed(6);

  status.textContent = "Coordinates pinned (drag marker to fine-tune).";
  showElement(values, true);

  const nearest = findNearestLandmark(pendingCoordinates.lat, pendingCoordinates.lng);
  if (nearest && contextEl) {
    contextEl.textContent = `Near ${nearest.place.name} (${formatDistance(nearest.distance)})`;
  }

  const distFromCampus = haversineDistance(
    { lat: CAMPUS_CENTER[0], lng: CAMPUS_CENTER[1] },
    pendingCoordinates
  );

  if (warningEl) {
    if (distFromCampus > CAMPUS_MAX_RADIUS_METRES) {
      warningEl.textContent = `Note: This point is ${formatDistance(distFromCampus)} from campus center (outside main campus bounds).`;
      showElement(warningEl, true);
    } else {
      showElement(warningEl, false);
    }
  }
}

function removePendingMarker() {
  if (pendingCoordinatesMarker) {
    map.removeLayer(pendingCoordinatesMarker);
    pendingCoordinatesMarker = null;
  }
}

function setPendingCoordinates(lat, lng) {
  pendingCoordinates = {
    lat: Number(lat),
    lng: Number(lng)
  };

  updateCoordinateDisplay();
  removePendingMarker();

  pendingCoordinatesMarker = L.marker(
    [pendingCoordinates.lat, pendingCoordinates.lng],
    {
      draggable: true,
      icon: L.divIcon({
        className: "",
        html: '<div class="kyamp-marker user-added"><i class="fa-solid fa-plus"></i></div>',
        iconSize: [34, 34],
        iconAnchor: [17, 31]
      })
    }
  ).addTo(map);

  pendingCoordinatesMarker.bindPopup("New place location (drag to adjust)");

  pendingCoordinatesMarker.on("dragend", () => {
    const position = pendingCoordinatesMarker.getLatLng();
    pendingCoordinates = {
      lat: position.lat,
      lng: position.lng
    };
    updateCoordinateDisplay();
  });
}

function setMapPickMode(mode) {
  mapPickMode = mode;
  const active = Boolean(mode);

  showElement($("#pickHint"), mode === "newPlace");
  showElement($("#cancelPickBtn"), mode === "newPlace");
  showElement($("#pickBanner"), active);

  if (mode === "newPlace") {
    $("#pickBannerText").textContent = "Click on the map to pin the new place's location";
  } else if (mode === "customOrigin") {
    $("#pickBannerText").textContent = "Click on the map to set your starting point";
  }

  $("#pickLocationBtn").innerHTML = mode === "newPlace"
    ? '<i class="fa-solid fa-crosshairs"></i> Click a point on the map'
    : '<i class="fa-solid fa-map-pin"></i> Pick location on map';

  $("#map").classList.toggle("map-picking", active);
}

function openAddPlacePanel() {
  restoreExploreAfterRoute();
  hideMobileSearchSuggestions();
  $("#addPanel").classList.remove("hidden");
  $("#explorePanel").classList.add("hidden");

  document.querySelectorAll(".panel-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.panel === "addPanel");
  });

  if (isMobileViewport()) {
    $(".sidebar").classList.add("mobile-open");
    setActiveMobileNav("add");
  }

  setAddPanelMode("place");
  setMapPickMode("newPlace");
}

function resetAddPlaceForm() {
  $("#addPlaceForm").reset();
  pendingCoordinates = null;
  removePendingMarker();
  updateCoordinateDisplay();
  setMapPickMode(null);
}

function saveNewPlace(event) {
  event.preventDefault();

  const name = $("#newPlaceName").value.trim();
  const category = normalizeCategory($("#newPlaceCategory").value);
  const description = $("#newPlaceDescription").value.trim();

  if (!name) {
    showToast("Enter the place name first.");
    $("#newPlaceName").focus();
    return;
  }

  if (!pendingCoordinates) {
    showToast("Select the place's location on the map first.");
    return;
  }

  const newPlace = {
    id: makeId(),
    name,
    category,
    description: description || "Added by a Kyamp user.",
    lat: pendingCoordinates.lat,
    lng: pendingCoordinates.lng,
    createdAt: new Date().toISOString()
  };

  const savedPlaces = getAddedPlaces();
  savedPlaces.push(newPlace);

  if (!writeStorage(STORAGE_KEYS.addedPlaces, savedPlaces)) {
    return;
  }
  insertPlaceToSupabase(newPlace);

  allPlaces.push({
    ...newPlace,
    source: "local",
    userAdded: true
  });

  resetAddPlaceForm();
  refreshPlacesView();

  const savedPlace = allPlaces.find((place) => place.id === newPlace.id);
  if (savedPlace) {
    selectPlace(savedPlace, true);
  }

  $("#addPanel").classList.add("hidden");
  $("#explorePanel").classList.remove("hidden");

  document.querySelectorAll(".panel-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.panel === "explorePanel");
  });

  showToast("Place added and synced.");
}

/* =========================================
   GPS / POSITIONING, SMOOTHING & HEADING
   ========================================= */

function updateAccuracyUI(accuracy) {
  const pill = $("#gpsAccuracyPill");
  const text = $("#gpsAccuracyText");
  if (!pill || !text) return;

  if (!Number.isFinite(accuracy)) {
    showElement(pill, false);
    return;
  }

  const rounded = Math.round(accuracy);
  const lowAcc = rounded > 25;
  pill.classList.toggle("low-accuracy", lowAcc);
  text.textContent = lowAcc
    ? `GPS accuracy: ±${rounded} m (weak signal — step outdoors)`
    : `GPS accuracy: ±${rounded} m (high precision)`;
  showElement(pill, true);
}

function setLocationMarkerAt(lat, lng, heading) {
  const point = [lat, lng];
  if (!currentLocationMarker) {
    currentLocationMarker = L.marker(point, {
      icon: createUserLocationIcon(heading),
      title: "Your location",
      zIndexOffset: 1000
    }).addTo(map);
  } else {
    currentLocationMarker.setLatLng(point);
    currentLocationMarker.setIcon(createUserLocationIcon(heading));
  }
}

function animateUserMarkerTo(targetLat, targetLng, heading) {
  if (liveAnimationFrameId) {
    cancelAnimationFrame(liveAnimationFrameId);
    liveAnimationFrameId = null;
  }

  if (!smoothedPosition) {
    smoothedPosition = { lat: targetLat, lng: targetLng };
    setLocationMarkerAt(targetLat, targetLng, heading);
    return;
  }

  const startLat = smoothedPosition.lat;
  const startLng = smoothedPosition.lng;
  const moveDist = haversineDistance(smoothedPosition, { lat: targetLat, lng: targetLng });

  if (moveDist < 0.4 || moveDist > 120) {
    smoothedPosition = { lat: targetLat, lng: targetLng };
    setLocationMarkerAt(targetLat, targetLng, heading);
    return;
  }

  const durationMs = 320;
  const startTime = performance.now();

  const step = (now) => {
    const progress = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - progress, 3);
    const curLat = startLat + (targetLat - startLat) * eased;
    const curLng = startLng + (targetLng - startLng) * eased;

    smoothedPosition = { lat: curLat, lng: curLng };
    setLocationMarkerAt(curLat, curLng, heading);

    if (progress < 1) {
      liveAnimationFrameId = requestAnimationFrame(step);
    } else {
      liveAnimationFrameId = null;
    }
  };

  liveAnimationFrameId = requestAnimationFrame(step);
}

function showCurrentLocation(position, moveMap = true) {
  const { latitude, longitude, accuracy, heading, speed } = position.coords;

  if (Number.isFinite(heading) && (Number.isFinite(speed) ? speed > 0.35 : true)) {
    deviceHeading = heading;
  } else if (currentLocation) {
    const moved = haversineDistance(currentLocation, { lat: latitude, lng: longitude });
    if (moved >= 1.5 && moved <= 60) {
      deviceHeading = computeBearing(currentLocation, { lat: latitude, lng: longitude });
    }
  }

  currentLocation = {
    lat: latitude,
    lng: longitude,
    accuracy: Number.isFinite(accuracy) ? accuracy : null
  };

  animateUserMarkerTo(latitude, longitude, deviceHeading);

  currentLocationMarker?.bindPopup(
    `Your location${
      currentLocation.accuracy
        ? `<br>Accuracy: ±${Math.round(currentLocation.accuracy)} m`
        : ""
    }`
  );

  if (accuracyCircle) {
    map.removeLayer(accuracyCircle);
  }

  if (currentLocation.accuracy) {
    accuracyCircle = L.circle([latitude, longitude], {
      radius: Math.min(currentLocation.accuracy, 75),
      color: "#1a73e8",
      weight: 1,
      fillColor: "#1a73e8",
      fillOpacity: 0.1,
      interactive: false
    }).addTo(map);
  }

  $("#locateBtn")?.classList.add("gps-locked");
  updateAccuracyUI(currentLocation.accuracy);
  updateDestinationCardDistance();

  if (!customRouteOrigin) {
    $("#routeOriginLabel").textContent = currentLocation.accuracy
      ? `Live GPS (±${Math.round(currentLocation.accuracy)} m)`
      : "Live GPS active";
  }

  renderPlaces();

  if (moveMap) {
    map.flyTo([latitude, longitude], 18, { duration: 0.5 });
  }
}

function locateUser(silent = false) {
  if (!navigator.geolocation) {
    if (!silent) showToast("This browser does not support GPS location.");
    return;
  }

  if (!silent) setMapStatus("Acquiring high-accuracy GPS...");

  navigator.geolocation.getCurrentPosition(
    (position) => {
      showCurrentLocation(position, true);
      setMapStatus(
        `GPS locked (±${Math.round(position.coords.accuracy || 0)} m)`
      );
    },
    (error) => {
      console.warn("GPS error:", error);
      if (silent) return;

      const messages = {
        1: "Location permission denied. Enable GPS access in your browser.",
        2: "Location unavailable. Try moving to an open area.",
        3: "Location request timed out. Please try again."
      };

      showToast(messages[error.code] || "Could not get your location.");
      setMapStatus("GPS unavailable — pick a start point on the map.");
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 2000
    }
  );
}

window.addEventListener("deviceorientationabsolute", (event) => {
  if (typeof event.alpha === "number") {
    deviceHeading = (360 - event.alpha) % 360;
    if (currentLocationMarker) {
      currentLocationMarker.setIcon(createUserLocationIcon(deviceHeading));
    }
  }
});

/* =========================================
   GOOGLE MAPS STYLE PATH LAYOUT & ROUTING
   ========================================= */

function setCustomRouteOrigin(lat, lng, label = null) {
  customRouteOrigin = {
    lat: Number(lat),
    lng: Number(lng),
    label: label || `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`
  };

  $("#routeOriginSelect").value = "custom";
  $("#routeOriginLabel").textContent = customRouteOrigin.label;
}

function clearCustomRouteOrigin() {
  customRouteOrigin = null;
  $("#routeOriginSelect").value = "gps";
  $("#routeOriginLabel").textContent = currentLocation
    ? `Live GPS (±${Math.round(currentLocation.accuracy || 0)} m)`
    : "Waiting for GPS...";
}

function getActiveRouteOrigin() {
  if (customRouteOrigin) {
    return customRouteOrigin;
  }
  if (currentLocation) {
    return {
      lat: currentLocation.lat,
      lng: currentLocation.lng,
      label: "Your location"
    };
  }
  return null;
}

function clearRouteGraphics() {
  routeLayerGroup.clearLayers();
  routeCasingLayer = null;
  routeMainLayer = null;
  routeDashLayer = null;
  completedRouteLayer = null;
  routeOriginPin = null;
  routeDestPin = null;
  routeEtaTooltip = null;
}

function clearRoute(invalidateRequest = true) {
  if (invalidateRequest) {
    routeRequestId++;
  }

  clearRouteGraphics();
  routeData = null;
  offRouteCounter = 0;

  showElement($("#routePanel"), false);
  showElement($("#navigationStatus"), false);
  showElement($("#startNavigationBtn"), true);
  showElement($("#stopNavigationBtn"), false);

  $("#directionsList").innerHTML = "";

  restoreExploreAfterRoute();
  stopNavigation(false);
  renderPlaces();
}

function renderGoogleStyleRoute(coordinates, origin, destination, durationSec, distanceMetres, modeKey) {
  clearRouteGraphics();

  const isWalking = modeKey === "pedestrian";
  const mainColor = isWalking ? "#1a73e8" : "#185abc";
  const casingColor = isWalking ? "#0d47a1" : "#0b367a";

  completedRouteLayer = L.polyline([], {
    color: "#9aa0a6",
    weight: 6,
    opacity: 0.75,
    lineCap: "round",
    lineJoin: "round",
    interactive: false
  }).addTo(routeLayerGroup);

  routeCasingLayer = L.polyline(coordinates, {
    color: casingColor,
    weight: isWalking ? 9 : 10,
    opacity: 0.9,
    lineCap: "round",
    lineJoin: "round",
    interactive: false
  }).addTo(routeLayerGroup);

  routeMainLayer = L.polyline(coordinates, {
    color: mainColor,
    weight: isWalking ? 5.5 : 6.5,
    opacity: 1,
    lineCap: "round",
    lineJoin: "round",
    interactive: false
  }).addTo(routeLayerGroup);

  if (isWalking) {
    routeDashLayer = L.polyline(coordinates, {
      color: "#ffffff",
      weight: 2.5,
      opacity: 0.85,
      dashArray: "1, 9",
      lineCap: "round",
      interactive: false
    }).addTo(routeLayerGroup);
  }

  const startCoord = coordinates[0] || [origin.lat, origin.lng];
  const endCoord = coordinates[coordinates.length - 1] || [destination.lat, destination.lng];

  routeOriginPin = L.marker(startCoord, {
    icon: createGmapsOriginIcon(),
    zIndexOffset: 920
  })
    .bindPopup(`<strong>Start:</strong> ${escapeHTML(origin.label || "Starting point")}`)
    .addTo(routeLayerGroup);

  routeDestPin = L.marker(endCoord, {
    icon: createGmapsDestIcon(),
    zIndexOffset: 950
  })
    .bindPopup(`<strong>Destination:</strong> ${escapeHTML(destination.name)}`)
    .addTo(routeLayerGroup);

  const midIdx = Math.floor(coordinates.length / 2);
  const midPoint = coordinates[midIdx] || endCoord;
  const modeMeta = TRAVEL_MODES[modeKey] || TRAVEL_MODES.pedestrian;

  routeEtaTooltip = L.tooltip({
    permanent: true,
    direction: "top",
    offset: [0, -10],
    className: "gmaps-eta-tooltip",
    interactive: false
  })
    .setLatLng(midPoint)
    .setContent(
      `<div class="eta-pill-inner">
         <i class="fa-solid ${modeMeta.icon}"></i>
         <div>
           <span>${escapeHTML(formatDuration(durationSec))}</span>
           <span class="eta-pill-sub">${escapeHTML(formatDistance(distanceMetres))}</span>
         </div>
       </div>`
    )
    .addTo(routeLayerGroup);
}

function decodePolyline(encoded, precision = 6) {
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coordinates = [];
  const factor = Math.pow(10, precision);

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    result = 0;
    shift = 0;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    coordinates.push([lng / factor, lat / factor]);
  }

  return coordinates;
}

function normalizeRouteCoordinates(shape) {
  if (!shape) {
    throw new Error("The routing service returned no route geometry.");
  }

  let coordinates;

  if (Array.isArray(shape)) {
    coordinates = shape;
  } else if (shape.type === "LineString" && Array.isArray(shape.coordinates)) {
    coordinates = shape.coordinates;
  } else if (
    shape.geometry &&
    shape.geometry.type === "LineString" &&
    Array.isArray(shape.geometry.coordinates)
  ) {
    coordinates = shape.geometry.coordinates;
  } else if (typeof shape === "string") {
    coordinates = decodePolyline(shape, 6);
  }

  if (!Array.isArray(coordinates) || coordinates.length < 2) {
    throw new Error("Unexpected route geometry format.");
  }

  return coordinates.map((point) => [Number(point[1]), Number(point[0])]);
}

function getTurnIconClass(maneuverType, instruction = "") {
  const text = instruction.toLowerCase();
  if (maneuverType === 4 || /arrive|destination/.test(text)) return "fa-flag-checkered";
  if (/sharp left|turn left/.test(text)) return "fa-arrow-turn-up fa-flip-horizontal";
  if (/slight left|bear left|keep left/.test(text)) return "fa-arrow-up-left";
  if (/sharp right|turn right/.test(text)) return "fa-arrow-turn-up";
  if (/slight right|bear right|keep right/.test(text)) return "fa-arrow-up-right";
  if (/u-turn/.test(text)) return "fa-arrow-rotate-left";
  return "fa-arrow-up";
}

function normalizeManeuvers(leg) {
  const maneuvers = Array.isArray(leg?.maneuvers) ? leg.maneuvers : [];

  return maneuvers.map((maneuver, index) => {
    const instruction =
      maneuver.instruction ||
      maneuver.verbal_transition_alert_instruction ||
      maneuver.verbal_pre_transition_instruction ||
      "Continue along the path.";

    return {
      index,
      type: maneuver.type,
      iconClass: getTurnIconClass(maneuver.type, instruction),
      instruction,
      distance: Number(maneuver.length || 0) * 1000,
      time: Number(maneuver.time || 0),
      beginShapeIndex: Number(maneuver.begin_shape_index || 0),
      endShapeIndex: Number(maneuver.end_shape_index || maneuver.begin_shape_index || 0)
    };
  });
}

async function requestRoute(origin, destination, costing = "pedestrian") {
  const payload = {
    locations: [
      { lat: origin.lat, lon: origin.lng, type: "break" },
      { lat: destination.lat, lon: destination.lng, type: "break" }
    ],
    costing,
    directions_options: {
      units: "kilometers",
      language: "en"
    },
    shape_format: "geojson"
  };

  if (costing === "pedestrian") {
    payload.costing_options = {
      pedestrian: {
        walking_speed: 4.7,
        walkway_factor: 0.75,
        sidewalk_factor: 0.85,
        alley_factor: 1.0,
        use_tracks: 0.8
      }
    };
  }

  const response = await fetch(ROUTING_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Routing service returned HTTP ${response.status}.`);
  }

  const data = await response.json();

  if (data.error || !data.trip || !Array.isArray(data.trip.legs)) {
    throw new Error(
      data.error || data.status_message || "No route was found."
    );
  }

  const leg = data.trip.legs[0];
  const coordinates = normalizeRouteCoordinates(leg.shape);
  const summary = data.trip.summary || leg.summary || {};

  const cumulativeDistances = [0];
  for (let i = 1; i < coordinates.length; i++) {
    const segDist = haversineDistance(
      { lat: coordinates[i - 1][0], lng: coordinates[i - 1][1] },
      { lat: coordinates[i][0], lng: coordinates[i][1] }
    );
    cumulativeDistances.push(cumulativeDistances[i - 1] + segDist);
  }

  const totalDistanceMetres =
    cumulativeDistances[cumulativeDistances.length - 1] ||
    Number(summary.length || 0) * 1000;

  return {
    coordinates,
    cumulativeDistances,
    totalDistanceMetres,
    durationSeconds: Number(summary.time || 0),
    maneuvers: normalizeManeuvers(leg)
  };
}

async function getWalkingDirections(preserveNavigation = false) {
  if (!selectedPlace) {
    showToast("Choose a destination first.");
    return;
  }

  collapseExploreForRoute();
  const origin = getActiveRouteOrigin();

  if (!origin) {
    showElement($("#routePanel"), true);
    $("#routeDestination").textContent = selectedPlace.name;
    $("#routeDistance").textContent = "—";
    $("#routeDuration").textContent = "—";
    $("#directionsList").innerHTML = `
      <div class="empty-state">
        Waiting for your GPS location, or tap the pin icon above to pick a starting point on the map.
      </div>
    `;
    locateUser();
    return;
  }

  const wasNavigating = preserveNavigation && navigationActive;
  clearRouteGraphics();

  const requestId = ++routeRequestId;
  const destination = selectedPlace;
  const modeMeta = TRAVEL_MODES[activeTravelMode] || TRAVEL_MODES.pedestrian;

  $("#routeDestination").textContent = destination.name;
  $("#routeViaLabel").textContent = modeMeta.via;

  if (!wasNavigating) {
    $("#routeDistance").textContent = "…";
    $("#routeDuration").textContent = "…";
    $("#directionsList").innerHTML = '<p class="empty-state">Calculating route...</p>';
  }

  showElement($("#routePanel"), true);
  showElement($("#navigationStatus"), true);
  $("#navigationStatus").classList.remove("warning");
  $("#navigationStatus").textContent = wasNavigating
    ? "Recalculating route..."
    : `Finding best ${modeMeta.label.toLowerCase()} path...`;
  showElement($("#destinationCard"), false);

  try {
    const result = await requestRoute(origin, destination, activeTravelMode);

    if (requestId !== routeRequestId) return;

    routeData = {
      ...result,
      mode: activeTravelMode,
      destination,
      origin,
      currentSegmentIndex: 0,
      currentStepIndex: 0
    };
    offRouteCounter = 0;

    renderGoogleStyleRoute(
      result.coordinates,
      origin,
      destination,
      result.durationSeconds,
      result.totalDistanceMetres,
      activeTravelMode
    );

    const dist = result.totalDistanceMetres;
    $("#walkModeTime").textContent = formatDuration(dist / TRAVEL_MODES.pedestrian.speedMps);
    $("#bikeModeTime").textContent = formatDuration(dist / TRAVEL_MODES.bicycle.speedMps);
    $("#carModeTime").textContent = formatDuration(dist / TRAVEL_MODES.auto.speedMps);

    renderPlaces();

    if (!wasNavigating) {
      fitActiveRouteBounds();
    }

    $("#routeDistance").textContent = `(${formatDistance(result.totalDistanceMetres)})`;
    $("#routeDuration").textContent = formatDuration(result.durationSeconds);

    renderDirections(result.maneuvers, 0);

    $("#navigationStatus").textContent = wasNavigating
      ? "Route updated. Continue following the blue path."
      : customRouteOrigin
        ? "Previewing route. Switch origin to Live GPS to start turn-by-turn navigation."
        : "Route ready. Tap Start to begin turn-by-turn guidance.";

    setMapStatus(`${modeMeta.label} route ready.`);
  } catch (error) {
    if (requestId !== routeRequestId) return;

    console.error("Routing error:", error);

    const straightLine = haversineDistance(origin, destination);
    const fallbackSec = straightLine / modeMeta.speedMps;

    renderGoogleStyleRoute(
      [
        [origin.lat, origin.lng],
        [destination.lat, destination.lng]
      ],
      origin,
      destination,
      fallbackSec,
      straightLine,
      activeTravelMode
    );

    $("#routeDistance").textContent = `(~${formatDistance(straightLine)})`;
    $("#routeDuration").textContent = `~${formatDuration(fallbackSec)}`;

    $("#directionsList").innerHTML = `
      <div class="empty-state">
        Routing server unavailable — showing direct line (${formatDistance(straightLine)}).
      </div>
    `;

    $("#navigationStatus").textContent =
      "Offline fallback: follow the direct path line.";
  } finally {
    isRerouting = false;
  }
}

function fitActiveRouteBounds() {
  if (!routeMainLayer) return;
  const bounds = routeMainLayer.getBounds();
  if (bounds.isValid()) {
    map.fitBounds(bounds, {
      paddingTopLeft: [45, 75],
      paddingBottomRight: [45, 75],
      maxZoom: 18
    });
  }
}

function renderDirections(maneuvers, activeStepIndex = 0) {
  const list = $("#directionsList");

  if (!maneuvers.length) {
    list.innerHTML = `
      <h3 class="directions-heading">Steps</h3>
      <p class="empty-state">Follow the highlighted blue path on the map.</p>
    `;
    return;
  }

  list.innerHTML = `
    <h3 class="directions-heading">Turn-by-turn steps</h3>
    ${maneuvers
      .map((step, index) => {
        const stateClass =
          index < activeStepIndex
            ? " completed-step"
            : index === activeStepIndex
              ? " active-step"
              : "";

        return `
          <div class="direction-step${stateClass}" data-step-index="${index}">
            <span class="direction-turn-icon">
              <i class="fa-solid ${escapeHTML(step.iconClass)}"></i>
            </span>
            <div>
              <p>${escapeHTML(step.instruction)}</p>
              ${
                step.distance > 0
                  ? `<p class="direction-distance">${escapeHTML(formatDistance(step.distance))}</p>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("")}
  `;
}

/* =========================================
   LIVE SNAP-TO-PATH & REROUTING ENGINE
   ========================================= */

function startNavigation() {
  if (!routeData || !routeMainLayer) {
    showToast("Get directions before starting navigation.");
    return;
  }

  if (!navigator.geolocation) {
    showToast("This browser does not support GPS navigation.");
    return;
  }

  if (navigationActive) return;

  const hadCustomOrigin = Boolean(customRouteOrigin);
  if (hadCustomOrigin) {
    clearCustomRouteOrigin();
    showToast("Switched starting point to your live GPS location.");
  }

  navigationActive = true;
  lastNavigationPosition = null;
  offRouteCounter = 0;

  showElement($("#startNavigationBtn"), false);
  showElement($("#stopNavigationBtn"), true);
  showElement($("#navigationStatus"), true);

  $("#navigationStatus").classList.remove("warning");
  $("#navigationStatus").textContent =
    "Live guidance active. Follow the blue path.";

  if (hadCustomOrigin && currentLocation) {
    getWalkingDirections(true);
  }

  navigationWatchId = navigator.geolocation.watchPosition(
    (position) => {
      showCurrentLocation(position, false);
      updateNavigationProgress(position);
    },
    (error) => {
      console.warn("Navigation GPS error:", error);
      $("#navigationStatus").classList.add("warning");
      $("#navigationStatus").textContent =
        "GPS signal weak or blocked. Move toward an open walkway.";
    },
    {
      enableHighAccuracy: true,
      maximumAge: 1000,
      timeout: 15000
    }
  );
}

function stopNavigation(showMessage = true) {
  navigationActive = false;

  if (navigationWatchId !== null) {
    navigator.geolocation.clearWatch(navigationWatchId);
    navigationWatchId = null;
  }

  showElement($("#startNavigationBtn"), Boolean(routeData));
  showElement($("#stopNavigationBtn"), false);

  if (showMessage && routeData) {
    showElement($("#navigationStatus"), true);
    $("#navigationStatus").classList.remove("warning");
    $("#navigationStatus").textContent = "Trip ended.";
  }
}

function snapToRouteProgress(position) {
  const coords = routeData?.coordinates;
  if (!coords || coords.length < 2) return null;

  const startSeg = Math.max(0, (routeData.currentSegmentIndex || 0) - 2);
  let best = null;

  for (let i = startSeg; i < coords.length - 1; i++) {
    const proj = projectPointToSegment(
      position,
      { lat: coords[i][0], lng: coords[i][1] },
      { lat: coords[i + 1][0], lng: coords[i + 1][1] }
    );

    if (!best || proj.distance < best.distance) {
      best = {
        segmentIndex: i,
        ...proj
      };
    }
  }

  if (!best && startSeg > 0) {
    for (let i = 0; i < startSeg; i++) {
      const proj = projectPointToSegment(
        position,
        { lat: coords[i][0], lng: coords[i][1] },
        { lat: coords[i + 1][0], lng: coords[i + 1][1] }
      );
      if (!best || proj.distance < best.distance) {
        best = { segmentIndex: i, ...proj };
      }
    }
  }

  return best;
}

function updateNavigationProgress(position) {
  if (!navigationActive || !routeData) return;

  const coords = position.coords;
  const accuracy = Number.isFinite(coords.accuracy) ? coords.accuracy : 50;

  let rawPoint = {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracy
  };

  if (lastNavigationPosition) {
    const jumpDist = haversineDistance(lastNavigationPosition, rawPoint);
    if (jumpDist > 45 && accuracy > 20) {
      return;
    }
    const alpha = accuracy <= 12 ? 0.65 : accuracy <= 25 ? 0.45 : 0.25;
    rawPoint = {
      lat: lastNavigationPosition.lat + (rawPoint.lat - lastNavigationPosition.lat) * alpha,
      lng: lastNavigationPosition.lng + (rawPoint.lng - lastNavigationPosition.lng) * alpha,
      accuracy
    };
  }

  lastNavigationPosition = rawPoint;

  const distanceToDestination = haversineDistance(
    lastNavigationPosition,
    routeData.destination
  );

  if (distanceToDestination <= Math.max(15, Math.min(24, accuracy * 0.8)) && accuracy <= 40) {
    const destCoord = routeData.coordinates[routeData.coordinates.length - 1] || [
      routeData.destination.lat,
      routeData.destination.lng
    ];
    completedRouteLayer?.setLatLngs(routeData.coordinates);
    routeCasingLayer?.setLatLngs([]);
    routeMainLayer?.setLatLngs([]);
    routeDashLayer?.setLatLngs([]);
    routeOriginPin?.setLatLng(destCoord);

    stopNavigation(false);
    $("#routeDistance").textContent = "(0 m)";
    $("#routeDuration").textContent = "Arrived";
    $("#navigationStatus").classList.remove("warning");
    $("#navigationStatus").textContent = `You have arrived at ${routeData.destination.name}!`;
    showToast(`Arrived at ${routeData.destination.name}.`);
    return;
  }

  const snap = snapToRouteProgress(lastNavigationPosition);
  if (!snap) return;

  const offRouteThreshold = Math.max(28, Math.min(55, accuracy * 1.15));

  if (accuracy <= 45 && snap.distance > offRouteThreshold) {
    offRouteCounter++;
    $("#navigationStatus").classList.add("warning");
    $("#navigationStatus").textContent =
      `Off route by ~${Math.round(snap.distance)} m. ${offRouteCounter >= 2 ? "Recalculating..." : "Return to the blue path."}`;

    if (offRouteCounter >= 2 && !isRerouting) {
      isRerouting = true;
      offRouteCounter = 0;
      getWalkingDirections(true);
    }
    return;
  }

  offRouteCounter = 0;
  $("#navigationStatus").classList.remove("warning");

  if (snap.segmentIndex >= routeData.currentSegmentIndex) {
    routeData.currentSegmentIndex = snap.segmentIndex;
  }

  const shouldSnapLine = snap.distance <= Math.max(14, accuracy * 0.75);
  const activePoint = shouldSnapLine
    ? [snap.snappedLat, snap.snappedLng]
    : [lastNavigationPosition.lat, lastNavigationPosition.lng];

  const completedCoords = [
    ...routeData.coordinates.slice(0, snap.segmentIndex + 1),
    activePoint
  ];
  const remainingCoords = [
    activePoint,
    ...routeData.coordinates.slice(snap.segmentIndex + 1)
  ];

  completedRouteLayer?.setLatLngs(completedCoords);
  routeCasingLayer?.setLatLngs(remainingCoords);
  routeMainLayer?.setLatLngs(remainingCoords);
  routeDashLayer?.setLatLngs(remainingCoords);
  routeOriginPin?.setLatLng(activePoint);

  const segStartDist = routeData.cumulativeDistances[snap.segmentIndex] || 0;
  const segEndDist = routeData.cumulativeDistances[snap.segmentIndex + 1] || segStartDist;
  const coveredDist = segStartDist + snap.t * (segEndDist - segStartDist);
  const remainingDist = Math.max(0, routeData.totalDistanceMetres - coveredDist);
  const modeMeta = TRAVEL_MODES[routeData.mode] || TRAVEL_MODES.pedestrian;
  const remainingSec = remainingDist / modeMeta.speedMps;

  $("#routeDistance").textContent = `(${formatDistance(remainingDist)})`;
  $("#routeDuration").textContent = formatDuration(remainingSec);

  if (routeEtaTooltip && remainingCoords.length > 1) {
    const mid = remainingCoords[Math.floor(remainingCoords.length / 2)];
    routeEtaTooltip.setLatLng(mid);
    routeEtaTooltip.setContent(
      `<div class="eta-pill-inner">
         <i class="fa-solid ${modeMeta.icon}"></i>
         <div>
           <span>${escapeHTML(formatDuration(remainingSec))}</span>
           <span class="eta-pill-sub">${escapeHTML(formatDistance(remainingDist))}</span>
         </div>
       </div>`
    );
  }

  const nextStepIdx = routeData.maneuvers.findIndex(
    (m, idx) => idx > routeData.currentStepIndex && m.beginShapeIndex > snap.segmentIndex
  );
  const activeStep =
    nextStepIdx === -1
      ? routeData.maneuvers.length - 1
      : Math.max(0, nextStepIdx - 1);

  if (activeStep !== routeData.currentStepIndex) {
    routeData.currentStepIndex = activeStep;
    renderDirections(routeData.maneuvers, activeStep);
    const activeEl = document.querySelector(`.direction-step[data-step-index="${activeStep}"]`);
    activeEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  const currentInstruction =
    routeData.maneuvers[routeData.currentStepIndex]?.instruction ||
    "Follow the path to your destination.";

  $("#navigationStatus").textContent =
    `${currentInstruction} (${formatDistance(remainingDist)} left)`;

  map.panTo([coords.latitude, coords.longitude], {
    animate: true,
    duration: 0.3
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden && navigationActive) {
    stopNavigation(true);
  }
});

/* =========================================
   SAVE / REMOVE PLACES
   ========================================= */

function toggleSavedPlace() {
  if (!selectedPlace) return;

  const savedIds = getSavedPlaceIds();
  const alreadySaved = savedIds.includes(selectedPlace.id);

  const updatedIds = alreadySaved
    ? savedIds.filter((id) => id !== selectedPlace.id)
    : [...savedIds, selectedPlace.id];

  if (!writeStorage(STORAGE_KEYS.savedPlaces, updatedIds)) return;

  $("#savePlaceBtn").innerHTML = alreadySaved
    ? '<i class="fa-regular fa-bookmark"></i> Save place'
    : '<i class="fa-solid fa-bookmark"></i> Remove from saved';

  renderPlaces();
  showToast(alreadySaved ? "Place removed from saved places." : "Place saved in this browser.");
}

async function deleteAddedPlace() {
  if (!selectedPlace?.userAdded) return;

  const placeId = selectedPlace.id;
  const placeName = selectedPlace.name;
  const confirmed = window.confirm(
    `Remove "${placeName}" from your added places?`
  );

  if (!confirmed) return;

  const remainingPlaces = getAddedPlaces().filter(
    (place) => place.id !== placeId
  );

  if (!writeStorage(STORAGE_KEYS.addedPlaces, remainingPlaces)) return;

  await deletePlaceFromSupabase(placeId);

  if (routeData?.destination?.id === placeId) {
    clearRoute();
  }

  selectedPlace = null;
  showElement($("#destinationCard"), false);

  refreshPlacesView();
  showToast("Your added place has been removed.");
}

/* =========================================
   EVENT BINDINGS
   ========================================= */

document.querySelectorAll(".layer-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    setBasemap(btn.dataset.basemap);
  });
});

document.querySelectorAll(".mode-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeTravelMode = btn.dataset.travelMode || "pedestrian";
    document.querySelectorAll(".mode-pill").forEach((p) => {
      p.classList.toggle("active", p === btn);
    });
    if (selectedPlace) {
      getWalkingDirections(false);
    }
  });
});

$("#searchInput").addEventListener("input", (event) => {
  searchTerm = event.target.value;
  renderPlaces();
});

$("#clearSearchBtn").addEventListener("click", () => {
  $("#searchInput").value = "";
  searchTerm = "";
  hideMobileSearchSuggestions();
  renderPlaces();
  $("#searchInput").focus();
});

document.querySelectorAll(".category-chip").forEach((button) => {
  button.addEventListener("click", () => {
    activeCategory = button.dataset.category;

    document.querySelectorAll(".category-chip").forEach((chip) => {
      chip.classList.toggle("active", chip === button);
    });

    renderPlaces();
  });
});

$("#mobileSearchSuggestions")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-suggestion-id]");
  if (!button) return;

  const place = allPlaces.find((item) => item.id === button.dataset.suggestionId);
  if (place) {
    hideMobileSearchSuggestions();
    $("#searchInput")?.blur();
    $(".sidebar")?.classList.remove("mobile-open");
    selectPlace(place, true);
  }
});

$("#placesList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-place-id]");
  if (!button) return;

  const place = allPlaces.find((item) => item.id === button.dataset.placeId);
  if (place) {
    hideMobileSearchSuggestions();
    selectPlace(place, true);
    if (isMobileViewport()) {
      $(".sidebar").classList.remove("mobile-open");
    }
  }
});

document.querySelectorAll(".panel-tab").forEach((button) => {
  button.addEventListener("click", () => {
    const targetPanel = button.dataset.panel;

    $("#explorePanel").classList.toggle("hidden", targetPanel !== "explorePanel");
    $("#addPanel").classList.toggle("hidden", targetPanel !== "addPanel");

    document.querySelectorAll(".panel-tab").forEach((tab) => {
      tab.classList.toggle("active", tab === button);
    });

    if (targetPanel === "addPanel") {
      hideMobileSearchSuggestions();
      setAddPanelMode("place");
      setMapPickMode("newPlace");
    } else {
      setMapPickMode(null);
    }
  });
});

$("#pickLocationBtn").addEventListener("click", () => {
  setMapPickMode(mapPickMode === "newPlace" ? null : "newPlace");

  if (mapPickMode === "newPlace") {
    if (isMobileViewport()) {
      $(".sidebar").classList.remove("mobile-open");
    }
    showToast("Click the map where the new place is located.");
  }
});

$("#cancelPickBtn").addEventListener("click", () => {
  setMapPickMode(null);
});

$("#pickOriginBtn").addEventListener("click", () => {
  setMapPickMode(mapPickMode === "customOrigin" ? null : "customOrigin");
  if (mapPickMode === "customOrigin") {
    if (isMobileViewport()) {
      $(".sidebar").classList.remove("mobile-open");
    }
    showToast("Click anywhere on the map to set your starting point.");
  }
});

$("#routeOriginSelect").addEventListener("change", (event) => {
  if (event.target.value === "gps") {
    clearCustomRouteOrigin();
    if (selectedPlace) getWalkingDirections();
  } else if (event.target.value === "custom") {
    setMapPickMode("customOrigin");
    showToast("Click on the map to choose your starting point.");
  }
});

$("#setAsOriginBtn").addEventListener("click", () => {
  if (!selectedPlace) return;
  setCustomRouteOrigin(selectedPlace.lat, selectedPlace.lng, selectedPlace.name);
  showElement($("#destinationCard"), false);
  showToast(`Starting point set to ${selectedPlace.name}. Now choose a destination.`);
});

$("#swapRouteBtn").addEventListener("click", () => {
  if (!routeData || !customRouteOrigin) {
    showToast("Pin a custom starting point first to swap origin and destination.");
    return;
  }

  const prevOrigin = { ...customRouteOrigin };
  const prevDest = { ...routeData.destination };

  setCustomRouteOrigin(prevDest.lat, prevDest.lng, prevDest.name);
  selectedPlace = {
    id: `swapped-${Date.now()}`,
    name: prevOrigin.label,
    category: "Other",
    description: "Swapped route destination.",
    lat: prevOrigin.lat,
    lng: prevOrigin.lng,
    source: "local",
    userAdded: false
  };

  getWalkingDirections(false);
});

$("#recenterRouteBtn").addEventListener("click", fitActiveRouteBounds);

map.on("click", (event) => {
  if (!mapPickMode) return;

  if (mapPickMode === "newPlace") {
    setPendingCoordinates(event.latlng.lat, event.latlng.lng);
    setMapPickMode(null);
    if (isMobileViewport()) {
      $(".sidebar").classList.add("mobile-open");
      setActiveMobileNav("add");
    }
    showToast("Location selected. Complete the form and save.");
  } else if (mapPickMode === "customOrigin") {
    const nearest = findNearestLandmark(event.latlng.lat, event.latlng.lng);
    const label = nearest && nearest.distance < 35
      ? `Near ${nearest.place.name}`
      : `${event.latlng.lat.toFixed(5)}, ${event.latlng.lng.toFixed(5)}`;

    setCustomRouteOrigin(event.latlng.lat, event.latlng.lng, label);
    setMapPickMode(null);
    if (selectedPlace) {
      getWalkingDirections();
    }
  }
});

$("#addPlaceForm").addEventListener("submit", saveNewPlace);
$("#addRoomForm")?.addEventListener("submit", saveRoomToBuilding);
$("#modeNewPlaceBtn")?.addEventListener("click", () => setAddPanelMode("place"));
$("#modeAddRoomBtn")?.addEventListener("click", () => setAddPanelMode("room"));

$("#useCurrentLocationBtn").addEventListener("click", () => {
  if (!navigator.geolocation) {
    showToast("This browser does not support GPS location.");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (position) => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;

      showCurrentLocation(position, true);
      setPendingCoordinates(lat, lng);
      setMapPickMode(null);

      showToast(
        `GPS location pinned (±${Math.round(position.coords.accuracy || 0)} m).`
      );
    },
    (error) => {
      console.warn("Could not use current location:", error);
      showToast(
        error.code === 1
          ? "Allow location access in your browser to use GPS."
          : "Could not determine your location. Pick it on the map instead."
      );
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 2000
    }
  );
});

$("#mapAddBtn").addEventListener("click", () => {
  openAddPlacePanel();
});

$("#mapCampusBtn").addEventListener("click", () => {
  map.flyTo(CAMPUS_CENTER, 17, { duration: 0.5 });
});

$("#locateBtn").addEventListener("click", () => locateUser(false));
$("#mapLocateBtn").addEventListener("click", () => locateUser(false));

$("#refreshPlacesBtn").addEventListener("click", () => {
  loadPlaces(true);
});

$("#getDirectionsBtn").addEventListener("click", () => getWalkingDirections(false));
$("#startNavigationBtn").addEventListener("click", startNavigation);
$("#stopNavigationBtn").addEventListener("click", () => stopNavigation(true));
$("#closeRouteBtn").addEventListener("click", () => clearRoute(true));

$("#closeDestinationBtn").addEventListener("click", () => {
  selectedPlace = null;
  showElement($("#destinationCard"), false);
  renderPlaces();
});

$("#savePlaceBtn").addEventListener("click", toggleSavedPlace);
$("#deletePlaceBtn").addEventListener("click", deleteAddedPlace);

/* =========================================
   MOBILE NAVIGATION
   ========================================= */

document.querySelectorAll("[data-mobile-action]").forEach((button) => {
  button.addEventListener("click", () => {
    const action = button.dataset.mobileAction;
    setActiveMobileNav(action);

    if (action === "explore") {
      restoreExploreAfterRoute();
      hideMobileSearchSuggestions();
      $(".sidebar").classList.remove("mobile-open");
      setMapPickMode(null);
      setTimeout(() => map.invalidateSize(), 250);
    }

    if (action === "places") {
      restoreExploreAfterRoute();
      $("#explorePanel").classList.remove("hidden");
      $("#addPanel").classList.add("hidden");
      document.querySelectorAll(".panel-tab").forEach((tab) => {
        tab.classList.toggle("active", tab.dataset.panel === "explorePanel");
      });
      setMapPickMode(null);
      $(".sidebar").classList.add("mobile-open");
    }

    if (action === "add") {
      openAddPlacePanel();
    }

    if (action === "route") {
      hideMobileSearchSuggestions();
      if (routeData || selectedPlace) {
        collapseExploreForRoute();
        $("#routePanel").classList.remove("hidden");
        $(".sidebar").classList.add("mobile-open");
      } else {
        showToast("Select a destination first to view directions.");
      }
    }
  });
});

window.addEventListener("resize", () => {
  if (!isMobileViewport()) {
    hideMobileSearchSuggestions();
  }
  map.invalidateSize();
});

/* =========================================
   START APPLICATION
   ========================================= */

updateCoordinateDisplay();
loadPlaces(false);
locateUser(true);