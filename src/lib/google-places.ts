/**
 * Servicio de búsqueda de negocios usando Google Places API
 * Requiere VITE_GOOGLE_PLACES_API_KEY en .env.local
 * Obtén tu key en: https://console.cloud.google.com/
 */

const GOOGLE_PLACES_API_KEY = import.meta.env.VITE_GOOGLE_PLACES_API_KEY || "";
const GOOGLE_PLACES_BASE_URL = "https://maps.googleapis.com/maps/api/place";

export interface GooglePlaceResult {
  place_id: string;
  name: string;
  formatted_address: string;
  international_phone_number?: string;
  website?: string;
  rating?: number;
  user_ratings_total?: number;
  types?: string[];
  geometry?: {
    location: { lat: number; lng: number };
  };
  photos?: Array<{ photo_reference: string; width: number; height: number }>;
}

export interface GooglePlacesResponse {
  results: GooglePlaceResult[];
  status: string;
  error_message?: string;
  next_page_token?: string;
}

/**
 * Busca negocios por nicho (keyword) y ciudad usando Google Places Text Search
 */
export async function googlePlacesSearch(
  query: string,
  pageToken?: string
): Promise<GooglePlacesResponse> {
  if (!GOOGLE_PLACES_API_KEY) {
    throw new Error(
      "VITE_GOOGLE_PLACES_API_KEY no configurada. Agrega tu API key de Google Places a .env.local"
    );
  }

  const params = new URLSearchParams({
    query,
    key: GOOGLE_PLACES_API_KEY,
    language: "es",
    region: "cl",
    ...(pageToken ? { pagetoken: pageToken } : {}),
  });

  const res = await fetch(
    `${GOOGLE_PLACES_BASE_URL}/textsearch/json?${params}`,
    { method: "GET" }
  );

  if (!res.ok) {
    throw new Error(`Google Places API error: ${res.status}`);
  }

  const data: GooglePlacesResponse = await res.json();

  if (data.status !== "OK" && data.status !== "ZERO_RESULTS") {
    throw new Error(
      data.error_message || `Google Places API status: ${data.status}`
    );
  }

  return data;
}

/**
 * Obtiene detalles de un lugar específico (incluye teléfono, web, etc.)
 */
export async function googlePlacesDetails(
  placeId: string
): Promise<GooglePlaceResult | null> {
  if (!GOOGLE_PLACES_API_KEY) {
    throw new Error("VITE_GOOGLE_PLACES_API_KEY no configurada");
  }

  const params = new URLSearchParams({
    place_id: placeId,
    fields:
      "name,formatted_address,international_phone_number,website,rating,user_ratings_total,types,geometry,photos",
    key: GOOGLE_PLACES_API_KEY,
    language: "es",
  });

  const res = await fetch(
    `${GOOGLE_PLACES_BASE_URL}/details/json?${params}`,
    { method: "GET" }
  );

  if (!res.ok) {
    return null;
  }

  const data = await res.json();

  if (data.status !== "OK") {
    return null;
  }

  return data.result as GooglePlaceResult;
}

/**
 * Convierte un resultado de Google Places a un Lead del CRM
 */
export function googlePlaceToLead(
  place: GooglePlaceResult,
  ciudad: string,
  nicho: string
): any {
  return {
    nombre: place.name || "",
    telefono: place.international_phone_number || "",
    email: "", // Google Places no provee email
    ciudad: ciudad,
    pais: "CL",
    fuente: "google_places",
    score: Math.round((place.rating || 3) * 20), // 0-100 basado en rating
    nivel: place.rating && place.rating >= 4 ? "alto" : place.rating && place.rating >= 3 ? "medio" : "bajo",
    tipo_lead: nicho || "Oportunidad caliente",
    propuesta_valor: "Servicio de CRM y automatización de WhatsApp",
    mensaje_whatsapp: `Hola ${place.name}, tengo una propuesta para tu negocio en ${ciudad}.`,
    web: place.website || "",
    whatsapp: place.international_phone_number || "",
    instagram: "",
    direccion: place.formatted_address || "",
    region: ciudad,
    notas: `Encontrado vía Google Places. Rating: ${place.rating || "N/A"} (${place.user_ratings_total || 0} reseñas)`,
    mensaje_email: "",
    origen: "búsqueda google places",
    campaign_name: `Búsqueda Google Places: ${nicho} ${ciudad}`,
    estado_gestion: "nuevo",
  };
}
