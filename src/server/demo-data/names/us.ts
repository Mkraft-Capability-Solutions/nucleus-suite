import type { NamePack } from "./types";

export const US: NamePack = {
  country: "us", currency: "USD", indicativeInrPerUnit: 88.4, phone: { prefix: "+1", digits: 10 }, idFormat: "999-99-9999",
  female: ["Emma", "Olivia", "Ava", "Sophia", "Isabella", "Mia", "Abigail", "Madison", "Chloe", "Harper", "Avery", "Ella", "Scarlett", "Grace", "Natalie", "Hailey"],
  male: ["Liam", "Noah", "Ethan", "Mason", "Logan", "Lucas", "Jackson", "Aiden", "Elijah", "Carter", "Wyatt", "Caleb", "Owen", "Nathan", "Dylan", "Hunter"],
  surnames: { all: ["Johnson", "Miller", "Davis", "Garcia", "Rodriguez", "Martinez", "Anderson", "Jackson", "White", "Harris", "Martin", "Thompson", "Moore", "Young", "Allen", "King"] },
  holidays: [["01-01", "New Year's Day"], ["07-04", "Independence Day"], ["11-11", "Veterans Day"], ["12-25", "Christmas Day"]],
};
