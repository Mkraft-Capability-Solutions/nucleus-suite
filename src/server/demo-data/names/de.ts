import type { NamePack } from "./types";

export const DE: NamePack = {
  country: "de", currency: "EUR", indicativeInrPerUnit: 102.2, phone: { prefix: "+49", digits: 11 }, idFormat: "A99999999",
  female: ["Emma", "Mia", "Hannah", "Sophia", "Lena", "Lea", "Marie", "Anna", "Laura", "Julia", "Katharina", "Johanna", "Clara", "Greta", "Luisa", "Frieda"],
  male: ["Lukas", "Leon", "Finn", "Jonas", "Paul", "Felix", "Maximilian", "Elias", "Noah", "Ben", "Moritz", "Tobias", "Florian", "Jan", "Niklas", "Stefan"],
  surnames: { all: ["Müller", "Schmidt", "Schneider", "Fischer", "Weber", "Meyer", "Wagner", "Becker", "Schulz", "Hoffmann", "Koch", "Richter", "Klein", "Wolf", "Neumann", "Braun"] },
  holidays: [["01-01", "Neujahr"], ["05-01", "Tag der Arbeit"], ["10-03", "Tag der Deutschen Einheit"], ["12-25", "Weihnachten"]],
};
