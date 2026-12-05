/**
 * Servicio de búsqueda de negocios usando SerpAPI (Google Search)
 * Requiere VITE_SERPAPI_API_KEY en .env.local
 * Obtén tu key en: https://serpapi.com/
 */

export interface SerpApiLocalPlace {
  position: number;
  title: string;
  type?: string;
  rating?: number;
  reviews?: number;
  description?: string;
  address?: string;
  phone?: string;
  link?: string;
  links?: {
    phone?: string;
    website?: string;
  };
  gps_coordinates?: { latitude: number; longitude: number };
  place_id?: string;
}

export interface SerpApiLocalResults {
  places?: SerpApiLocalPlace[];
  more_locations_link?: string;
}

export interface SerpApiOrganicResult {
  position: number;
  title: string;
  link: string;
  snippet: string;
  displayed_link?: string;
  source?: string;
}

export interface SerpApiResponse {
  search_metadata: {
    status: string;
    google_url: string;
    total_results?: number;
  };
  local_results?: SerpApiLocalResults;
  organic_results?: SerpApiOrganicResult[];
  error?: string;
}

/**
 * Busca negocios por nicho y ciudad usando SerpAPI Google Search
 */
export async function serpApiSearch(
  query: string,
  apiKey: string
): Promise<SerpApiResponse> {
  if (!apiKey) {
    throw new Error(
      "VITE_SERPAPI_API_KEY no configurada. Agrega tu API key de SerpAPI a .env.local"
    );
  }

  const params = new URLSearchParams({
    q: query,
    api_key: apiKey,
    engine: "google",
    gl: "cl",      // Chile
    hl: "es",      // Español
    num: "10",     // Número de resultados
  });

  const res = await fetch(`https://serpapi.com/search.json?${params}`, {
    method: "GET",
  });

  if (!res.ok) {
    throw new Error(`SerpAPI error: ${res.status}`);
  }

  const data: SerpApiResponse = await res.json();

  if (data.error) {
    throw new Error(data.error);
  }

  return data;
}

/**
 * Convierte un resultado local de SerpAPI (places) a un Lead del CRM
 */
export function serpApiLocalPlaceToLead(
  place: SerpApiLocalPlace,
  ciudad: string,
  nicho: string
): any {
  const phone = place.phone || place.links?.phone?.replace("tel:", "") || "";
  const web = place.links?.website || place.link || "";

  return {
    nombre: place.title || "",
    telefono: phone,
    email: "",
    ciudad: ciudad,
    pais: "CL",
    fuente: "serpapi",
    score: place.rating ? Math.round(place.rating * 20) : 50,
    nivel: place.rating && place.rating >= 4 ? "alto" : place.rating && place.rating >= 3 ? "medio" : "bajo",
    tipo_lead: nicho || "Oportunidad caliente",
    propuesta_valor: "Servicio de CRM y automatización de WhatsApp",
    mensaje_whatsapp: `Hola ${place.title}, tengo una propuesta para tu negocio en ${ciudad}.`,
    web: web,
    whatsapp: phone,
    instagram: "",
    direccion: place.address || "",
    region: ciudad,
    notas: `Encontrado vía SerpAPI Google Search. Rating: ${place.rating || "N/A"} (${place.reviews || 0} reseñas)`,
    mensaje_email: "",
    origen: "búsqueda serpapi",
    campaign_name: `Búsqueda SerpAPI: ${nicho} ${ciudad}`,
    estado_gestion: "nuevo",
  };
}

/**
 * Convierte un resultado orgánico de SerpAPI a un Lead del CRM
 */
export function serpApiOrganicResultToLead(
  result: SerpApiOrganicResult,
  ciudad: string,
  nicho: string
): any {
  return {
    nombre: result.title || "",
    telefono: "",
    email: "",
    ciudad: ciudad,
    pais: "CL",
    fuente: "serpapi",
    score: 50,
    nivel: "medio",
    tipo_lead: nicho || "Oportunidad caliente",
    propuesta_valor: "Servicio de CRM y automatización de WhatsApp",
    mensaje_whatsapp: `Hola ${result.title}, tengo una propuesta para tu negocio en ${ciudad}.`,
    web: result.link || "",
    whatsapp: "",
    instagram: "",
    direccion: "",
    region: ciudad,
    notas: `Encontrado vía SerpAPI Google Search (resultado orgánico). ${result.snippet || ""}`,
    mensaje_email: "",
    origen: "búsqueda serpapi",
    campaign_name: `Búsqueda SerpAPI: ${nicho} ${ciudad}`,
    estado_gestion: "nuevo",
  };
}

/**
 * Combina local_results y organic_results en una lista unificada de leads
 */
export function serpApiResultsToLeads(
  response: SerpApiResponse,
  ciudad: string,
  nicho: string
): any[] {
  const leads: any[] = [];

  // Procesar local_results.places primero (tienen más datos: teléfono, dirección, rating)
  const localPlaces = response.local_results?.places || [];
  for (const place of localPlaces) {
    const leadData = serpApiLocalPlaceToLead(place, ciudad, nicho);
    leads.push({
      id: place.place_id || place.title + "-" + place.position,
      nombre: leadData.nombre,
      telefono: leadData.telefono,
      email: leadData.email,
      ciudad: leadData.ciudad,
      pais: leadData.pais,
      estado: leadData.estado_gestion || "nuevo",
      fuente: leadData.fuente || "serpapi",
      score: leadData.score || 0,
      nivel: leadData.nivel || "medio",
      tipo_lead: leadData.tipo_lead || "Oportunidad caliente",
      propuesta_valor: leadData.propuesta_valor || "",
      mensaje_whatsapp: leadData.mensaje_whatsapp || "",
      web: leadData.web || "",
      whatsapp: leadData.whatsapp || "",
      instagram: leadData.instagram || "",
      direccion: leadData.direccion || "",
      region: leadData.region || "",
      notas: leadData.notas || "",
      mensaje_email: leadData.mensaje_email || "",
      origen: leadData.origen || "búsqueda serpapi",
      campaign_name: leadData.campaign_name || "",
    });
  }

  // Procesar organic_results (tienen título y enlace)
  if (response.organic_results) {
    for (const result of response.organic_results) {
      const leadData = serpApiOrganicResultToLead(result, ciudad, nicho);
      leads.push({
        id: result.title + "-" + result.link,
        nombre: leadData.nombre,
        telefono: leadData.telefono,
        email: leadData.email,
        ciudad: leadData.ciudad,
        pais: leadData.pais,
        estado: leadData.estado_gestion || "nuevo",
        fuente: leadData.fuente || "serpapi",
        score: leadData.score || 0,
        nivel: leadData.nivel || "medio",
        tipo_lead: leadData.tipo_lead || "Oportunidad caliente",
        propuesta_valor: leadData.propuesta_valor || "",
        mensaje_whatsapp: leadData.mensaje_whatsapp || "",
        web: leadData.web || "",
        whatsapp: leadData.whatsapp || "",
        instagram: leadData.instagram || "",
        direccion: leadData.direccion || "",
        region: leadData.region || "",
        notas: leadData.notas || "",
        mensaje_email: leadData.mensaje_email || "",
        origen: leadData.origen || "búsqueda serpapi",
        campaign_name: leadData.campaign_name || "",
      });
    }
  }

  return leads;
}
