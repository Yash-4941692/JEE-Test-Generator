import type { Subject } from "./types";

/**
 * JEE Main Paper 1 chapters — chapter level, not NTA "unit" level.
 *
 * The NTA syllabus groups 20 Physics (etc.) *units*, and several of those units
 * cover two or three textbook chapters ("Oscillations and Waves", "Optics",
 * "Atoms and Nuclei", "Electronic Devices"). Importing one JSON per chapter is
 * the normal workflow, so those combined names were split: every entry below is
 * one chapter and holds one JSON file. The only remaining multi-topic entry is
 * "Kinematics", which deliberately keeps straight-line, relative and projectile
 * motion together; circular motion is its own chapter.
 *
 * Names here are canonical: the Admin uploader matches them verbatim (through
 * `canonicalChapter`, which tolerates "&", case, plurals and the legacy
 * unit-level names in `LEGACY_CHAPTER_ALIASES`).
 */
export interface SyllabusChapter {
  name: string;
  topics: string[];
}

export const SYLLABUS: Record<Subject, SyllabusChapter[]> = {
  Physics: [
    { name: "Units and Measurements", topics: ["SI units & dimensions", "Dimensional analysis", "Errors & significant figures", "Vernier & screw gauge"] },
    { name: "Kinematics", topics: ["Motion in a straight line", "Relative velocity", "Projectile motion", "Motion graphs"] },
    { name: "Circular Motion", topics: ["Uniform circular motion", "Angular kinematics", "Centripetal & tangential acceleration", "Banking & conical pendulum"] },
    { name: "Laws of Motion", topics: ["Newton's laws", "Friction", "Pulley & constraint relations", "Pseudo forces"] },
    { name: "Work, Energy and Power", topics: ["Work–energy theorem", "Conservation of energy", "Potential energy & springs", "Power"] },
    { name: "Rotational Motion", topics: ["Moment of inertia", "Torque & angular momentum", "Rolling motion", "Equilibrium of rigid bodies"] },
    { name: "Gravitation", topics: ["Universal law of gravitation", "Orbital & escape velocity", "Kepler's laws", "Gravitational potential"] },
    { name: "Mechanical Properties of Solids", topics: ["Stress, strain & moduli", "Hooke's law", "Elastic potential energy", "Poisson's ratio"] },
    { name: "Mechanical Properties of Fluids", topics: ["Pressure & buoyancy", "Bernoulli & continuity", "Viscosity & terminal velocity", "Surface tension & capillarity"] },
    { name: "Thermal Properties of Matter", topics: ["Thermal expansion", "Calorimetry & latent heat", "Heat transfer", "Newton's law of cooling"] },
    { name: "Thermodynamics", topics: ["First law", "Isothermal & adiabatic processes", "Second law & entropy", "Carnot engine & efficiency"] },
    { name: "Kinetic Theory of Gases", topics: ["Ideal gas laws", "Kinetic interpretation of temperature", "Degrees of freedom & mean free path", "Specific heats"] },
    { name: "Oscillations", topics: ["SHM equations & energy", "Pendulums & springs", "Damped oscillations", "Forced oscillations & resonance"] },
    { name: "Waves", topics: ["Wave equation & superposition", "Standing waves", "Beats & organ pipes", "Doppler effect"] },
    { name: "Electric Charges and Fields", topics: ["Coulomb's law & field", "Gauss's law", "Electric dipole", "Field of continuous distributions"] },
    { name: "Electrostatic Potential and Capacitance", topics: ["Potential & potential energy", "Equipotential surfaces", "Capacitance & dielectrics", "Combinations & energy storage"] },
    { name: "Current Electricity", topics: ["Ohm's law & resistivity", "Kirchhoff's laws", "Wheatstone bridge & potentiometer", "Cells & electrical power"] },
    { name: "Moving Charges and Magnetism", topics: ["Biot–Savart & Ampere's law", "Force on moving charges", "Cyclotron", "Moving coil galvanometer"] },
    { name: "Magnetism and Matter", topics: ["Magnetic dipole & moment", "Para/dia/ferromagnetism", "Earth's magnetism", "Hysteresis"] },
    { name: "Electromagnetic Induction", topics: ["Faraday & Lenz laws", "Motional emf", "Self & mutual inductance", "Eddy currents"] },
    { name: "Alternating Current", topics: ["AC circuits & phasors", "Impedance & resonance", "Power factor", "Transformers"] },
    { name: "Electromagnetic Waves", topics: ["Displacement current", "Electromagnetic spectrum", "Wave properties & energy density"] },
    { name: "Ray Optics", topics: ["Reflection & refraction", "Lenses & mirrors", "Prism & dispersion", "Optical instruments"] },
    { name: "Wave Optics", topics: ["Interference & Young's double slit", "Diffraction", "Polarisation", "Huygens principle"] },
    { name: "Dual Nature of Matter and Radiation", topics: ["Photoelectric effect", "de Broglie wavelength", "Davisson–Germer experiment"] },
    { name: "Atoms", topics: ["Rutherford scattering", "Bohr model & spectra", "Hydrogen series", "X-rays"] },
    { name: "Nuclei", topics: ["Nuclear size & density", "Binding energy & mass defect", "Radioactivity & decay law", "Fission & fusion"] },
    { name: "Semiconductors", topics: ["Semiconductors & doping", "p-n junction & diode", "Rectifiers & zener", "Logic gates"] },
  ],
  Chemistry: [
    { name: "Some Basic Concepts in Chemistry", topics: ["Mole concept & stoichiometry", "Concentration terms", "Empirical & molecular formula"] },
    { name: "Atomic Structure", topics: ["Bohr & hydrogen spectrum", "Quantum numbers & orbitals", "Electronic configuration", "Heisenberg & de Broglie"] },
    { name: "Chemical Bonding and Molecular Structure", topics: ["VSEPR & geometry", "Hybridisation & MO theory", "Bond parameters", "Hydrogen bonding"] },
    { name: "Chemical Thermodynamics", topics: ["First law & enthalpy", "Hess's law", "Entropy & Gibbs energy", "Spontaneity"] },
    { name: "Solutions", topics: ["Raoult's law", "Colligative properties", "Henry's law", "Van't Hoff factor"] },
    { name: "Equilibrium", topics: ["Law of mass action", "Kp & Kc", "Ionic equilibria & buffers", "Solubility product"] },
    { name: "Redox Reactions", topics: ["Oxidation numbers", "Balancing redox equations", "Redox titrations", "Electrode processes"] },
    { name: "Electrochemistry", topics: ["Nernst equation", "Electrochemical cells", "Conductance & Kohlrausch law", "Electrolysis & batteries"] },
    { name: "Chemical Kinetics", topics: ["Rate laws & order", "Integrated rate equations", "Half-life", "Arrhenius & catalysis"] },
    { name: "Classification of Elements and Periodicity in Properties", topics: ["Periodic trends", "Atomic & ionic radii", "Ionisation enthalpy & electron gain", "Anomalies"] },
    { name: "p-Block Elements", topics: ["Group 13–14 trends", "Group 15–16 compounds", "Group 17 & 18 chemistry", "Oxides & oxoacids"] },
    { name: "d- and f-Block Elements", topics: ["Transition metal trends", "Oxidation states & colour", "Lanthanoid contraction", "Potassium dichromate & permanganate"] },
    { name: "Coordination Compounds", topics: ["IUPAC nomenclature", "Werner & VBT", "CFT & magnetic properties", "Isomerism & applications"] },
    { name: "Purification and Characterisation of Organic Compounds", topics: ["Distillation & crystallisation", "Chromatography", "Qualitative analysis", "Empirical formula determination"] },
    { name: "Basic Principles of Organic Chemistry", topics: ["IUPAC nomenclature", "Electronic effects & stability", "Acids & bases", "Isomerism"] },
    { name: "Hydrocarbons", topics: ["Alkanes & free radical halogenation", "Alkenes & electrophilic addition", "Alkynes", "Aromaticity & EAS"] },
    { name: "Organic Compounds Containing Halogens", topics: ["Haloalkanes & SN1/SN2", "Haloarenes", "Grignard reagents", "Polyhalogen compounds"] },
    { name: "Organic Compounds Containing Oxygen", topics: ["Alcohols, phenols & ethers", "Aldehydes & ketones", "Carboxylic acids & derivatives", "Named reactions"] },
    { name: "Organic Compounds Containing Nitrogen", topics: ["Amines & basicity", "Diazonium salts", "Amides & cyanides", "Hinsberg & carbylamine tests"] },
    { name: "Biomolecules", topics: ["Carbohydrates", "Proteins & enzymes", "Vitamins & nucleic acids", "Hormones"] },
    { name: "Principles Related to Practical Chemistry", topics: ["Salt analysis (cations & anions)", "Titrations", "Detection of functional groups", "Chemical tests"] },
  ],
  Mathematics: [
    { name: "Sets", topics: ["Set operations & Venn diagrams", "Power sets & subsets", "Cardinality", "De Morgan's laws"] },
    { name: "Relations and Functions", topics: ["Types of relations", "Equivalence relations", "Functions & composition", "Domain, range & inverse"] },
    { name: "Complex Numbers", topics: ["Algebra of complex numbers", "Argand plane & modulus/argument", "Roots of unity", "De Moivre's theorem"] },
    { name: "Quadratic Equations", topics: ["Nature of roots", "Relation between roots & coefficients", "Common roots", "Quadratic expressions & range"] },
    { name: "Matrices", topics: ["Matrix algebra & types", "Transpose & symmetric matrices", "Elementary operations", "Rank"] },
    { name: "Determinants", topics: ["Determinant properties", "Adjoint & inverse", "System of linear equations", "Area & Cramer's rule"] },
    { name: "Permutations and Combinations", topics: ["Fundamental principle", "Arrangements & selections", "Distribution problems", "Circular permutations"] },
    { name: "Binomial Theorem", topics: ["General & middle term", "Binomial coefficients", "Series expansions", "Multinomial results"] },
    { name: "Sequences and Series", topics: ["AP, GP & HP", "AM–GM–HM inequalities", "Sum of special series", "Recurrence relations"] },
    { name: "Limit, Continuity and Differentiability", topics: ["Limits & standard forms", "Continuity", "Differentiability", "Rolle's & Lagrange's MVT"] },
    { name: "Integral Calculus", topics: ["Indefinite integrals", "Definite integrals & properties", "Area under curves", "Reduction formulae"] },
    { name: "Differential Equations", topics: ["Order & degree", "Variable separable", "Linear differential equations", "Applications"] },
    { name: "Straight Lines", topics: ["Slope & equations of a line", "Distance & angle formulae", "Pair of straight lines", "Family of lines"] },
    { name: "Circle", topics: ["Equation & tangents", "Chord of contact", "Family of circles", "Radical axis"] },
    { name: "Conic Sections", topics: ["Parabola", "Ellipse", "Hyperbola", "Tangents & normals"] },
    { name: "Three Dimensional Geometry", topics: ["Direction cosines & ratios", "Line in space", "Plane equations", "Shortest distance"] },
    { name: "Vector Algebra", topics: ["Vector addition & products", "Scalar & vector triple product", "Angle between vectors", "Applications to geometry"] },
    { name: "Statistics", topics: ["Mean, median & mode", "Variance & standard deviation", "Mean deviation", "Grouped data"] },
    { name: "Probability", topics: ["Classical probability", "Conditional probability", "Bayes' theorem", "Binomial distribution"] },
    { name: "Trigonometric Ratios and Identities", topics: ["Ratios & standard angles", "Identities & transformations", "Multiple & submultiple angles", "Heights & distances"] },
    { name: "Trigonometric Equations", topics: ["General solutions", "Equations with compound angles", "Range of expressions", "Inequalities"] },
    { name: "Inverse Trigonometric Functions", topics: ["Principal values", "Identities", "Equations", "Graphs & domains"] },
  ],
};

export const SUBJECT_ORDER: Subject[] = ["Physics", "Chemistry", "Mathematics"];

export const SUBJECT_SHORT: Record<Subject, string> = {
  Physics: "PHY",
  Chemistry: "CHE",
  Mathematics: "MAT",
};

export const SUBJECT_ACCENT: Record<Subject, string> = {
  Physics: "#4f46e5",
  Chemistry: "#0d9488",
  Mathematics: "#d97706",
};

export const ALL_CHAPTERS: { subject: Subject; chapter: string; topics: string[] }[] =
  SUBJECT_ORDER.flatMap((subject) =>
    SYLLABUS[subject].map((c) => ({ subject, chapter: c.name, topics: c.topics })),
  );

export const TOTAL_UNITS = ALL_CHAPTERS.length;

export function chaptersOf(subject: Subject): string[] {
  return SYLLABUS[subject].map((c) => c.name);
}

export function isOfficialChapter(chapter: string): boolean {
  const needle = chapter.trim().toLowerCase();
  return ALL_CHAPTERS.some((c) => c.chapter.toLowerCase() === needle);
}

/** Loose key so "Units & Measurements", "units and measurement" and "UNITS-AND-MEASUREMENTS" all match. */
function chapterKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Former NTA-unit names that map onto exactly one chapter today. Combined names
 * that were split in two ("Optics" → Ray Optics + Wave Optics) are deliberately
 * absent: guessing which half an old file meant would misfile questions. Those
 * get a "did you mean" hint instead.
 */
export const LEGACY_CHAPTER_ALIASES: Record<Subject, Record<string, string>> = {
  Physics: {
    "rotational motion and rigid body dynamics": "Rotational Motion",
    "electronic devices": "Semiconductors",
    "semiconductor devices": "Semiconductors",
    "semiconductors and electronic devices": "Semiconductors",
  },
  Chemistry: {},
  Mathematics: {},
};

const STOP_WORDS = new Set(["and", "the", "of", "in", "for", "its", "a", "an", "to", "with"]);

/** "Concepts" and "Concept" should not be two different chapters. */
function normalizeWord(word: string): string {
  return word.length > 3 ? word.replace(/s$/, "") : word;
}

function meaningfulWords(value: string): string[] {
  return chapterKey(value)
    .split(" ")
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map(normalizeWord);
}

function isSubset(small: Set<string>, big: Set<string>): boolean {
  for (const word of small) if (!big.has(word)) return false;
  return true;
}

export function canonicalChapter(subject: Subject, chapter: string): string | null {
  const needle = chapterKey(chapter);
  if (!needle) return null;
  const chapters = SYLLABUS[subject];
  const exact = chapters.find((c) => chapterKey(c.name) === needle);
  if (exact) return exact.name;

  const legacy = LEGACY_CHAPTER_ALIASES[subject][needle] ?? LEGACY_CHAPTER_ALIASES[subject][needle.replace(/s\b/g, "")];
  if (legacy) return legacy;

  // "Units and Measurement" (singular) or "Units & Measurements" both hit "Units and Measurements".
  const singular = needle.replace(/s\b/g, "");
  const nearMiss = chapters.find((c) => chapterKey(c.name).replace(/s\b/g, "") === singular);
  if (nearMiss) return nearMiss.name;

  // Wording differences that leave the same words behind: "Some Basic Concepts
  // of Chemistry" for "…in Chemistry", "Chemical Bonding" for "Chemical Bonding
  // and Molecular Structure". Only accepted when exactly one chapter fits, so
  // shorthand like "Optics" still cannot pick a side.
  const words = new Set(meaningfulWords(chapter));
  if (!words.size) return null;
  const candidates = chapters.filter((c) => {
    const chapterWords = new Set(meaningfulWords(c.name));
    return words.size <= chapterWords.size
      ? isSubset(words, chapterWords)
      : isSubset(chapterWords, words);
  });
  return candidates.length === 1 ? candidates[0].name : null;
}

/**
 * Closest chapter names, used when an import names a chapter we do not have
 * (usually an old combined name such as "Optics" or "Atoms and Nuclei").
 */
export function suggestChapters(subject: Subject, chapter: string, limit = 3): string[] {
  const words = new Set(meaningfulWords(chapter));
  if (!words.size) return [];
  const scored = SYLLABUS[subject]
    .map((c) => {
      const nameWords = new Set(meaningfulWords(c.name));
      let score = 0;
      for (const word of words) {
        if (nameWords.has(word)) score += 2;
        else if ([...nameWords].some((n) => n.startsWith(word.slice(0, 4)) && word.length > 3)) score += 1;
      }
      return { name: c.name, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => entry.name);
}

/** Human message for an unreadable chapter, with suggestions when we have them. */
export function chapterError(subject: Subject, chapter: string): string {
  const suggestions = suggestChapters(subject, chapter);
  const base = `"${chapter}" is not a chapter for ${subject}`;
  return suggestions.length ? `${base}. Did you mean: ${suggestions.join(", ")}?` : base;
}

export function chapterTopics(subject: Subject, chapter: string): string[] {
  const hit = SYLLABUS[subject].find((c) => c.name.toLowerCase() === chapter.toLowerCase());
  return hit?.topics ?? [];
}
