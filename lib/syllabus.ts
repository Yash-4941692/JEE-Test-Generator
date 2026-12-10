import type { Subject } from "./types";

/**
 * Official NTA JEE Main Paper 1 syllabus — 54 units
 * (20 Physics + 20 Chemistry + 14 Mathematics).
 * Chapter names here are canonical: the Admin uploader uses them verbatim so
 * that question counts, gating and analytics all line up.
 */
export interface SyllabusChapter {
  name: string;
  topics: string[];
}

export const SYLLABUS: Record<Subject, SyllabusChapter[]> = {
  Physics: [
    { name: "Units and Measurements", topics: ["SI units & dimensions", "Dimensional analysis", "Errors & significant figures", "Vernier & screw gauge"] },
    { name: "Kinematics", topics: ["Motion in a straight line", "Relative velocity", "Projectile motion", "Uniform circular motion"] },
    { name: "Laws of Motion", topics: ["Newton's laws", "Friction", "Pulley & constraint relations", "Circular motion dynamics"] },
    { name: "Work, Energy and Power", topics: ["Work–energy theorem", "Conservation of energy", "Potential energy & springs", "Power"] },
    { name: "Rotational Motion and Rigid Body Dynamics", topics: ["Moment of inertia", "Torque & angular momentum", "Rolling motion", "Equilibrium of rigid bodies"] },
    { name: "Gravitation", topics: ["Universal law of gravitation", "Orbital & escape velocity", "Kepler's laws", "Gravitational potential"] },
    { name: "Mechanical Properties of Solids and Fluids", topics: ["Stress, strain & moduli", "Bernoulli & continuity", "Viscosity & terminal velocity", "Surface tension & capillarity"] },
    { name: "Thermal Properties of Matter", topics: ["Thermal expansion", "Calorimetry & latent heat", "Heat transfer", "Newton's law of cooling"] },
    { name: "Thermodynamics", topics: ["First law", "Isothermal & adiabatic processes", "Second law & entropy", "Carnot engine & efficiency"] },
    { name: "Kinetic Theory of Gases", topics: ["Ideal gas laws", "Kinetic interpretation of temperature", "Degrees of freedom & mean free path", "Specific heats"] },
    { name: "Oscillations and Waves", topics: ["SHM equations & energy", "Pendulums & springs", "Wave equation & superposition", "Beats, organ pipes & resonance"] },
    { name: "Electrostatics", topics: ["Coulomb's law & field", "Gauss's law", "Potential & capacitance", "Dielectrics & energy storage"] },
    { name: "Current Electricity", topics: ["Ohm's law & resistivity", "Kirchhoff's laws", "Wheatstone bridge & potentiometer", "Electrical power"] },
    { name: "Magnetic Effects of Current and Magnetism", topics: ["Biot–Savart & Ampere's law", "Force on moving charges", "Magnetic dipole & moving coil galvanometer", "Para/dia/ferromagnetism"] },
    { name: "Electromagnetic Induction and Alternating Currents", topics: ["Faraday & Lenz laws", "Self & mutual inductance", "AC circuits & resonance", "Transformers"] },
    { name: "Electromagnetic Waves", topics: ["Displacement current", "Electromagnetic spectrum", "Wave properties & energy density"] },
    { name: "Optics", topics: ["Reflection & refraction", "Lenses & mirrors", "Interference & Young's double slit", "Diffraction & polarisation"] },
    { name: "Dual Nature of Matter and Radiation", topics: ["Photoelectric effect", "de Broglie wavelength", "Davisson–Germer experiment"] },
    { name: "Atoms and Nuclei", topics: ["Bohr model & spectra", "Nuclear binding energy", "Radioactivity & decay law", "Fission & fusion"] },
    { name: "Electronic Devices", topics: ["Semiconductors & doping", "p-n junction & diode", "Rectifiers & zener", "Logic gates"] },
  ],
  Chemistry: [
    { name: "Some Basic Concepts in Chemistry", topics: ["Mole concept & stoichiometry", "Concentration terms", "Empirical & molecular formula"] },
    { name: "Atomic Structure", topics: ["Bohr & hydrogen spectrum", "Quantum numbers & orbitals", "Electronic configuration", "Heisenberg & de Broglie"] },
    { name: "Chemical Bonding and Molecular Structure", topics: ["VSEPR & geometry", "Hybridisation & MO theory", "Bond parameters", "Hydrogen bonding"] },
    { name: "Chemical Thermodynamics", topics: ["First law & enthalpy", "Hess's law", "Entropy & Gibbs energy", "Spontaneity"] },
    { name: "Solutions", topics: ["Raoult's law", "Colligative properties", "Henry's law", "Van't Hoff factor"] },
    { name: "Equilibrium", topics: ["Law of mass action", "Kp & Kc", "Ionic equilibria & buffers", "Solubility product"] },
    { name: "Redox Reactions and Electrochemistry", topics: ["Oxidation numbers & balancing", "Nernst equation", "Electrochemical cells", "Conductance & Kohlrausch law"] },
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
    { name: "Sets, Relations and Functions", topics: ["Sets & Venn diagrams", "Types of relations", "Functions & composition", "Inverse trigonometric functions"] },
    { name: "Complex Numbers and Quadratic Equations", topics: ["Algebra of complex numbers", "Argand plane & modulus/argument", "Roots of unity", "Quadratic equations & nature of roots"] },
    { name: "Matrices and Determinants", topics: ["Matrix algebra & types", "Determinants & properties", "Adjoint & inverse", "System of linear equations"] },
    { name: "Permutations and Combinations", topics: ["Fundamental principle", "Arrangements & selections", "Distribution problems", "Circular permutations"] },
    { name: "Binomial Theorem", topics: ["General & middle term", "Binomial coefficients", "Series expansions", "Multinomial results"] },
    { name: "Sequences and Series", topics: ["AP, GP & HP", "AM–GM–HM inequalities", "Sum of special series", "Recurrence relations"] },
    { name: "Limit, Continuity and Differentiability", topics: ["Limits & standard forms", "Continuity & differentiability", "Differentiation techniques", "Rolle's & Lagrange's MVT"] },
    { name: "Integral Calculus", topics: ["Indefinite integrals", "Definite integrals & properties", "Area under curves", "Differential equation basics"] },
    { name: "Differential Equations", topics: ["Order & degree", "Variable separable", "Linear differential equations", "Applications"] },
    { name: "Coordinate Geometry", topics: ["Straight lines & pair of lines", "Circles", "Parabola, ellipse & hyperbola", "Tangents & normals"] },
    { name: "Three Dimensional Geometry", topics: ["Direction cosines & ratios", "Line in space", "Plane equations", "Shortest distance"] },
    { name: "Vector Algebra", topics: ["Vector addition & products", "Scalar & vector triple product", "Angle between vectors", "Applications to geometry"] },
    { name: "Statistics and Probability", topics: ["Mean, median, variance", "Conditional probability", "Bayes' theorem", "Binomial distribution"] },
    { name: "Trigonometry", topics: ["Trigonometric ratios & identities", "Trigonometric equations", "Heights & distances", "Inverse trigonometric functions"] },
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

export const TOTAL_UNITS = ALL_CHAPTERS.length; // 54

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

export function canonicalChapter(subject: Subject, chapter: string): string | null {
  const needle = chapterKey(chapter);
  if (!needle) return null;
  const chapters = SYLLABUS[subject];
  const exact = chapters.find((c) => chapterKey(c.name) === needle);
  if (exact) return exact.name;
  // "Units and Measurement" (singular) or "Units & Measurements" both hit "Units and Measurements".
  const singular = needle.replace(/s\b/g, "");
  const nearMiss = chapters.find((c) => chapterKey(c.name).replace(/s\b/g, "") === singular);
  return nearMiss ? nearMiss.name : null;
}

export function chapterTopics(subject: Subject, chapter: string): string[] {
  const hit = SYLLABUS[subject].find((c) => c.name.toLowerCase() === chapter.toLowerCase());
  return hit?.topics ?? [];
}
