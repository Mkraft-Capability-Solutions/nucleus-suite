import type { NamePack } from "./types";

export const GB: NamePack = {
  country: "gb", currency: "GBP", indicativeInrPerUnit: 112.4, phone: { prefix: "+44", digits: 10 }, idFormat: "AA999999A",
  female: ["Olivia", "Amelia", "Isla", "Ava", "Emily", "Sophie", "Grace", "Lily", "Freya", "Ella", "Charlotte", "Poppy", "Evie", "Harriet", "Imogen", "Rosie"],
  male: ["Oliver", "George", "Harry", "Jack", "Charlie", "Thomas", "James", "William", "Henry", "Alfie", "Oscar", "Archie", "Edward", "Samuel", "Joseph", "Daniel"],
  surnames: { all: ["Smith", "Jones", "Taylor", "Brown", "Williams", "Wilson", "Davies", "Evans", "Thomas", "Roberts", "Walker", "Wright", "Hughes", "Green", "Hall", "Clarke"] },
  holidays: [["01-01", "New Year's Day"], ["12-25", "Christmas Day"], ["12-26", "Boxing Day"]],
};
