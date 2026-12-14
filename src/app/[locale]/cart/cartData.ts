export const cartStatusTemplates = {
  it: {
    lineReduced: "{title} aggiornato a {qty} per disponibilita limitata.",
    lineRemoved: "{title} rimosso dal carrello per esaurimento stock.",
    lineMigrated: "{title} aggiornato nel carrello dopo una modifica al catalogo.",
    invalidRemoved: "Un prodotto non piu disponibile e stato rimosso dal carrello.",
    addAdjusted: "{title}: disponibili solo {availableQty} pezzi. Aggiunti {addedQty}.",
    addRejected: "{title} non disponibile.",
  },
  en: {
    lineReduced: "{title} updated to {qty} because of limited stock.",
    lineRemoved: "{title} was removed from the cart because it is sold out.",
    lineMigrated: "{title} was updated in the cart after a catalog change.",
    invalidRemoved: "A product that is no longer available was removed from the cart.",
    addAdjusted: "{title}: only {availableQty} available. Added {addedQty}.",
    addRejected: "{title} is unavailable.",
  },
  de: {
    lineReduced: "{title} wurde wegen begrenztem Bestand auf {qty} angepasst.",
    lineRemoved: "{title} wurde aus dem Warenkorb entfernt, da es ausverkauft ist.",
    lineMigrated: "{title} wurde nach einer Katalogaenderung im Warenkorb aktualisiert.",
    invalidRemoved: "Ein nicht mehr verfuegbares Produkt wurde aus dem Warenkorb entfernt.",
    addAdjusted: "{title}: nur {availableQty} verfuegbar. {addedQty} hinzugefuegt.",
    addRejected: "{title} ist nicht verfuegbar.",
  },
  nl: {
    lineReduced: "{title} aangepast naar {qty} vanwege beperkte voorraad.",
    lineRemoved: "{title} is uit de winkelwagen verwijderd omdat het is uitverkocht.",
    lineMigrated: "{title} is na een cataloguswijziging bijgewerkt in de winkelwagen.",
    invalidRemoved: "Een product dat niet meer beschikbaar is, is uit de winkelwagen verwijderd.",
    addAdjusted: "{title}: nog maar {availableQty} beschikbaar. {addedQty} toegevoegd.",
    addRejected: "{title} is niet beschikbaar.",
  },
  da: {
    lineReduced: "{title} blev justeret til {qty} pga. begraenset lager.",
    lineRemoved: "{title} blev fjernet fra kurven, fordi varen er udsolgt.",
    lineMigrated: "{title} blev opdateret i kurven efter en katalogaendring.",
    invalidRemoved: "Et produkt, der ikke laengere er tilgaengeligt, blev fjernet fra kurven.",
    addAdjusted: "{title}: kun {availableQty} tilbage. {addedQty} tilfoejet.",
    addRejected: "{title} er ikke tilgaengelig.",
  },
  no: {
    lineReduced: "{title} ble justert til {qty} paa grunn av begrenset lager.",
    lineRemoved: "{title} ble fjernet fra handlekurven fordi varen er utsolgt.",
    lineMigrated: "{title} ble oppdatert i handlekurven etter en katalogendring.",
    invalidRemoved: "Et produkt som ikke lenger er tilgjengelig, ble fjernet fra handlekurven.",
    addAdjusted: "{title}: bare {availableQty} tilgjengelig. {addedQty} lagt til.",
    addRejected: "{title} er ikke tilgjengelig.",
  },
  es: {
    lineReduced: "Cantidad de {title} ajustada a {qty} por disponibilidad.",
    lineRemoved: "Se ha eliminado {title} porque se ha agotado.",
    lineMigrated: "Se ha actualizado {title} tras un cambio de catálogo.",
    invalidRemoved: "Se ha eliminado un producto que ya no está disponible.",
    addAdjusted: "{title} · Disponibles {availableQty}. Se han añadido {addedQty}.",
    addRejected: "{title} no está disponible.",
  },
  fr: {
    lineReduced: "Quantité de {title} ajustée à {qty} selon le stock disponible.",
    lineRemoved: "{title} a été retiré du panier car il est épuisé.",
    lineMigrated: "{title} a été mis à jour après une modification du catalogue.",
    invalidRemoved: "Un produit indisponible a été retiré du panier.",
    addAdjusted: "{title} · {availableQty} disponibles. Quantité ajoutée · {addedQty}.",
    addRejected: "{title} est indisponible.",
  },
};

export const countries = ["IT", "DE", "NL", "DK", "NO", "US", "GB", "ES", "FR"];
export type CartStatusTemplates = typeof cartStatusTemplates.it;
export type CountryItem = { code: string; name: string };
