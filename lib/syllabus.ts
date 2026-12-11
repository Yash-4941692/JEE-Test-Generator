import type { Subject } from "./types";

/**
 * JEE Main Paper 1 chapters, named and ordered exactly as the chapter list the
 * bank is imported from:
 *   pdf.questions.examgoal.com/past-years/jee/jee-main
 *
 * That page is the source of the per-chapter PDFs (Physics 31, Chemistry 32,
 * Mathematics 32), so the title on the PDF is the title here — "Structure of
 * Atom", "Work Power & Energy", "3D Geometry", "Semiconductor". A different
 * vocabulary on our side only ever produced refused imports.
 *
 * Chapters the source marks *out of syllabus* are kept and flagged, because
 * their PDFs still hold real PYQs: `outOfSyllabus: true`.
 *
 * Names are canonical. The Admin uploader matches them through
 * `canonicalChapter`, which tolerates "&", case, plurals, a leading "The", the
 * NCERT titles in `TEXTBOOK_CHAPTER_ALIASES` and our own previous chapter names
 * in `LEGACY_CHAPTER_ALIASES`. A name that covers two chapters is refused
 * rather than guessed — see `AMBIGUOUS_CHAPTERS`.
 *
 * `docs/CHAPTERS.md` is generated from this file; run `npm run docs:chapters`
 * after editing the lists below.
 */
export interface SyllabusChapter {
  name: string;
  topics: string[];
  /** On the source list but dropped from the current JEE Main syllabus. */
  outOfSyllabus?: boolean;
}

export const SYLLABUS: Record<Subject, SyllabusChapter[]> = {
  Physics: [
    {
      name: "Units & Measurements",
      topics: ["SI units & dimensions", "Dimensional analysis", "Errors & significant figures", "Vernier & screw gauge"],
    },
    {
      name: "Vector Algebra",
      topics: ["Vector addition & resolution", "Dot & cross product", "Components in 3D", "Vectors in physics"],
    },
    {
      name: "Motion in a Straight Line",
      topics: ["Displacement, velocity & acceleration", "Motion graphs", "Relative velocity in one dimension", "Free fall"],
    },
    {
      name: "Motion in a Plane",
      topics: ["Projectile motion", "Relative velocity in two dimensions", "River-boat problems", "Uniform circular motion"],
    },
    {
      name: "Circular Motion",
      topics: ["Uniform circular motion", "Angular kinematics", "Centripetal & tangential acceleration", "Banking & conical pendulum"],
    },
    {
      name: "Laws of Motion",
      topics: ["Newton's laws", "Friction", "Pulley & constraint relations", "Pseudo forces"],
    },
    {
      name: "Work Power & Energy",
      topics: ["Work–energy theorem", "Conservation of energy", "Potential energy & springs", "Power"],
    },
    {
      name: "Center of Mass and Collision",
      topics: ["Centre of mass of bodies", "Motion of the centre of mass", "Elastic & inelastic collisions", "Coefficient of restitution"],
    },
    {
      name: "Rotational Motion",
      topics: ["Moment of inertia", "Torque & angular momentum", "Rolling motion", "Equilibrium of rigid bodies"],
    },
    {
      name: "Mechanical Properties of Solids",
      topics: ["Stress, strain & moduli", "Hooke's law", "Elastic potential energy", "Poisson's ratio"],
    },
    {
      name: "Mechanical Properties of Fluids",
      topics: ["Pressure & buoyancy", "Bernoulli & continuity", "Viscosity & terminal velocity", "Surface tension & capillarity"],
    },
    {
      name: "Thermal Properties of Matter",
      topics: ["Thermal expansion", "Calorimetry & latent heat", "Heat transfer", "Newton's law of cooling"],
    },
    {
      name: "Thermodynamics",
      topics: ["First law", "Isothermal & adiabatic processes", "Second law & entropy", "Carnot engine & efficiency"],
    },
    {
      name: "Kinetic Theory of Gases",
      topics: ["Ideal gas laws", "Kinetic interpretation of temperature", "Degrees of freedom & mean free path", "Specific heats"],
    },
    {
      name: "Simple Harmonic Motion",
      topics: ["SHM equations & energy", "Pendulums & springs", "Damped oscillations", "Forced oscillations & resonance"],
    },
    {
      name: "Waves",
      topics: ["Wave equation & superposition", "Standing waves", "Beats & organ pipes", "Doppler effect"],
    },
    {
      name: "Gravitation",
      topics: ["Universal law of gravitation", "Orbital & escape velocity", "Kepler's laws", "Gravitational potential"],
    },
    {
      name: "Electrostatics",
      topics: ["Coulomb's law & field", "Gauss's law", "Electric dipole", "Potential & potential energy"],
    },
    {
      name: "Current Electricity",
      topics: ["Ohm's law & resistivity", "Kirchhoff's laws", "Wheatstone bridge & potentiometer", "Cells & electrical power"],
    },
    {
      name: "Capacitor",
      topics: ["Capacitance & dielectrics", "Series & parallel combinations", "Energy stored in a capacitor", "RC charging & discharging"],
    },
    {
      name: "Magnetic Effect of Current",
      topics: ["Biot–Savart & Ampere's law", "Force on moving charges", "Cyclotron", "Moving coil galvanometer"],
    },
    {
      name: "Magnetic Properties of Matter",
      topics: ["Magnetic dipole & moment", "Para/dia/ferromagnetism", "Earth's magnetism", "Hysteresis"],
    },
    {
      name: "Electromagnetic Induction",
      topics: ["Faraday & Lenz laws", "Motional emf", "Self & mutual inductance", "Eddy currents"],
    },
    {
      name: "Alternating Current",
      topics: ["AC circuits & phasors", "Impedance & resonance", "Power factor", "Transformers"],
    },
    {
      name: "Electromagnetic Waves",
      topics: ["Displacement current", "Electromagnetic spectrum", "Wave properties & energy density"],
    },
    {
      name: "Wave Optics",
      topics: ["Interference & Young's double slit", "Diffraction", "Polarisation", "Huygens principle"],
    },
    {
      name: "Geometrical Optics",
      topics: ["Reflection & refraction", "Lenses & mirrors", "Prism & dispersion", "Optical instruments"],
    },
    {
      name: "Atoms and Nuclei",
      topics: ["Rutherford scattering", "Bohr model & hydrogen spectrum", "Nuclear size, binding energy & mass defect", "Radioactivity, fission & fusion"],
    },
    {
      name: "Dual Nature of Radiation",
      topics: ["Photoelectric effect", "de Broglie wavelength", "Davisson–Germer experiment"],
    },
    {
      name: "Semiconductor",
      topics: ["Semiconductors & doping", "p-n junction & diode", "Rectifiers & zener", "Logic gates"],
    },
    {
      name: "Communication Systems",
      topics: ["Amplitude & frequency modulation", "Bandwidth of signals", "Propagation of electromagnetic waves", "Antennas & receivers"],
      outOfSyllabus: true,
    },
  ],
  Chemistry: [
    {
      name: "Some Basic Concepts of Chemistry",
      topics: ["Mole concept & stoichiometry", "Concentration terms", "Empirical & molecular formula"],
    },
    {
      name: "Structure of Atom",
      topics: ["Bohr & hydrogen spectrum", "Quantum numbers & orbitals", "Electronic configuration", "Heisenberg & de Broglie"],
    },
    {
      name: "Redox Reactions",
      topics: ["Oxidation numbers", "Balancing redox equations", "Redox titrations", "Electrode processes"],
    },
    {
      name: "Gaseous State",
      topics: ["Gas laws", "Ideal & real gases", "Kinetic theory of gases", "Critical constants & liquefaction"],
      outOfSyllabus: true,
    },
    {
      name: "Chemical Equilibrium",
      topics: ["Law of mass action", "Kp & Kc", "Le Chatelier's principle", "Degree of dissociation"],
    },
    {
      name: "Ionic Equilibrium",
      topics: ["Acids, bases & pH", "Buffers & Henderson equation", "Solubility product", "Salt hydrolysis"],
    },
    {
      name: "Solutions",
      topics: ["Raoult's law", "Colligative properties", "Henry's law", "Van't Hoff factor"],
    },
    {
      name: "Thermodynamics",
      topics: ["First law & enthalpy", "Hess's law", "Entropy & Gibbs energy", "Spontaneity"],
    },
    {
      name: "Electrochemistry",
      topics: ["Nernst equation", "Electrochemical cells", "Conductance & Kohlrausch law", "Electrolysis & batteries"],
    },
    {
      name: "Chemical Kinetics and Nuclear Chemistry",
      topics: ["Rate laws & order", "Integrated rate equations", "Arrhenius & catalysis", "Radioactivity & half-life"],
    },
    {
      name: "Solid State",
      topics: ["Unit cells & packing", "Crystal lattices", "Defects in solids", "Conductors & semiconductors"],
      outOfSyllabus: true,
    },
    {
      name: "Surface Chemistry",
      topics: ["Adsorption", "Colloids", "Emulsions & gels", "Catalysis"],
      outOfSyllabus: true,
    },
    {
      name: "Periodic Table & Periodicity",
      topics: ["Periodic trends", "Atomic & ionic radii", "Ionisation enthalpy & electron gain", "Anomalies"],
    },
    {
      name: "Chemical Bonding & Molecular Structure",
      topics: ["VSEPR & geometry", "Hybridisation & MO theory", "Bond parameters", "Hydrogen bonding"],
    },
    {
      name: "Isolation of Elements",
      topics: ["Concentration of ores", "Roasting & calcination", "Extraction of metals", "Refining"],
      outOfSyllabus: true,
    },
    {
      name: "Hydrogen",
      topics: ["Position in the periodic table", "Hydrides", "Water & hydrogen peroxide", "Hardness of water"],
      outOfSyllabus: true,
    },
    {
      name: "s-Block Elements",
      topics: ["Group 1 & 2 trends", "Compounds of sodium & calcium", "Biological importance", "Diagonal relationship"],
      outOfSyllabus: true,
    },
    {
      name: "p-Block Elements",
      topics: ["Group 13–14 trends", "Group 15–16 compounds", "Group 17 & 18 chemistry", "Oxides & oxoacids"],
    },
    {
      name: "d and f Block Elements",
      topics: ["Transition metal trends", "Oxidation states & colour", "Lanthanoid contraction", "Potassium dichromate & permanganate"],
    },
    {
      name: "Coordination Compounds",
      topics: ["IUPAC nomenclature", "Werner & VBT", "CFT & magnetic properties", "Isomerism & applications"],
    },
    {
      name: "Salt Analysis",
      topics: ["Cation analysis", "Anion analysis", "Group separation", "Confirmatory tests"],
    },
    {
      name: "Environmental Chemistry",
      topics: ["Air pollution", "Water pollution", "Green chemistry", "Ozone & greenhouse effect"],
      outOfSyllabus: true,
    },
    {
      name: "Basics of Organic Chemistry",
      topics: ["IUPAC nomenclature", "Electronic effects & stability", "Acids & bases", "Isomerism"],
    },
    {
      name: "Hydrocarbons",
      topics: ["Alkanes & free radical halogenation", "Alkenes & electrophilic addition", "Alkynes", "Aromaticity & EAS"],
    },
    {
      name: "Haloalkanes and Haloarenes",
      topics: ["SN1 & SN2 mechanisms", "Haloarenes", "Grignard reagents", "Polyhalogen compounds"],
    },
    {
      name: "Alcohols, Phenols and Ethers",
      topics: ["Properties & reactions of alcohols", "Phenols", "Ethers", "Named reactions"],
    },
    {
      name: "Aldehydes, Ketones and Carboxylic Acids",
      topics: ["Nucleophilic addition", "Aldol & Cannizzaro", "Carboxylic acids & derivatives", "Tests & named reactions"],
    },
    {
      name: "Compounds Containing Nitrogen",
      topics: ["Amines & basicity", "Diazonium salts", "Amides & cyanides", "Hinsberg & carbylamine tests"],
    },
    {
      name: "Polymers",
      topics: ["Classification of polymers", "Addition & condensation polymerisation", "Natural & synthetic rubbers", "Biodegradable polymers"],
      outOfSyllabus: true,
    },
    {
      name: "Biomolecules",
      topics: ["Carbohydrates", "Proteins & enzymes", "Vitamins & nucleic acids", "Hormones"],
    },
    {
      name: "Chemistry in Everyday Life",
      topics: ["Drugs & their classification", "Antacids & antihistamines", "Cleansing agents", "Food additives"],
      outOfSyllabus: true,
    },
    {
      name: "Practical Organic Chemistry",
      topics: ["Purification & crystallisation", "Chromatography", "Detection of functional groups", "Qualitative tests"],
    },
  ],
  Mathematics: [
    {
      name: "Sets and Relations",
      topics: ["Set operations & Venn diagrams", "Types of relations", "Equivalence relations", "Cardinality"],
    },
    {
      name: "Logarithm",
      topics: ["Laws of logarithms", "Change of base", "Logarithmic equations", "Exponential forms"],
    },
    {
      name: "Quadratic Equation and Inequalities",
      topics: ["Nature of roots", "Relation between roots & coefficients", "Quadratic expressions & range", "Linear & quadratic inequalities"],
    },
    {
      name: "Sequences and Series",
      topics: ["AP, GP & HP", "AM–GM–HM inequalities", "Sum of special series", "Recurrence relations"],
    },
    {
      name: "Mathematical Induction",
      topics: ["Principle of induction", "Summation identities", "Divisibility proofs", "Inequality proofs"],
      outOfSyllabus: true,
    },
    {
      name: "Binomial Theorem",
      topics: ["General & middle term", "Binomial coefficients", "Series expansions", "Multinomial results"],
    },
    {
      name: "Matrices and Determinants",
      topics: ["Matrix algebra & types", "Determinant properties", "Adjoint & inverse", "System of linear equations"],
    },
    {
      name: "Permutations and Combinations",
      topics: ["Fundamental principle", "Arrangements & selections", "Distribution problems", "Circular permutations"],
    },
    {
      name: "Probability",
      topics: ["Classical probability", "Conditional probability", "Bayes' theorem", "Binomial distribution"],
    },
    {
      name: "Vector Algebra",
      topics: ["Vector addition & products", "Scalar & vector triple product", "Angle between vectors", "Applications to geometry"],
    },
    {
      name: "3D Geometry",
      topics: ["Direction cosines & ratios", "Line in space", "Plane equations", "Shortest distance"],
    },
    {
      name: "Complex Numbers",
      topics: ["Algebra of complex numbers", "Argand plane & modulus/argument", "Roots of unity", "De Moivre's theorem"],
    },
    {
      name: "Statistics",
      topics: ["Mean, median & mode", "Variance & standard deviation", "Mean deviation", "Grouped data"],
    },
    {
      name: "Mathematical Reasoning",
      topics: ["Statements & logical connectives", "Truth tables", "Converse & contrapositive", "Validity of statements"],
      outOfSyllabus: true,
    },
    {
      name: "Trigonometric Ratio and Identities",
      topics: ["Ratios & standard angles", "Identities & transformations", "Multiple & submultiple angles", "Conditional identities"],
    },
    {
      name: "Trigonometric Equations",
      topics: ["General solutions", "Equations with compound angles", "Range of expressions", "Inequalities"],
      outOfSyllabus: true,
    },
    {
      name: "Inverse Trigonometric Functions",
      topics: ["Principal values", "Identities", "Equations", "Graphs & domains"],
    },
    {
      name: "Properties of Triangle",
      topics: ["Sine & cosine rule", "Projection formulae", "Area of a triangle", "Circumradius & inradius"],
      outOfSyllabus: true,
    },
    {
      name: "Height and Distance",
      topics: ["Angles of elevation & depression", "Heights of towers", "Distance problems", "Trigonometric applications"],
      outOfSyllabus: true,
    },
    {
      name: "Straight Lines and Pair of Straight Lines",
      topics: ["Slope & equations of a line", "Distance & angle formulae", "Pair of straight lines", "Family of lines"],
    },
    {
      name: "Circle",
      topics: ["Equation & tangents", "Chord of contact", "Family of circles", "Radical axis"],
    },
    {
      name: "Parabola",
      topics: ["Standard parabola", "Tangents & normals", "Focal chord & latus rectum", "Parametric form"],
    },
    {
      name: "Ellipse",
      topics: ["Standard ellipse", "Eccentricity & chords", "Tangents & normals", "Director circle"],
    },
    {
      name: "Hyperbola",
      topics: ["Standard hyperbola", "Asymptotes", "Conjugate hyperbola", "Parametric form"],
    },
    {
      name: "Functions",
      topics: ["Domain, range & types", "Composition & inverse", "Even, odd & periodic functions", "Graph transformations"],
    },
    {
      name: "Limits, Continuity and Differentiability",
      topics: ["Standard limits", "Continuity", "Differentiability", "Rolle's & Lagrange's MVT"],
    },
    {
      name: "Differentiation",
      topics: ["Basic rules & chain rule", "Derivatives of inverse trigonometric functions", "Implicit & parametric differentiation", "Higher order derivatives"],
    },
    {
      name: "Application of Derivatives",
      topics: ["Tangents & normals", "Maxima & minima", "Increasing & decreasing functions", "Rates of change"],
    },
    {
      name: "Indefinite Integrals",
      topics: ["Standard integrals", "Substitution", "Integration by parts", "Partial fractions"],
    },
    {
      name: "Definite Integration",
      topics: ["Properties of definite integrals", "Fundamental theorem", "Definite integrals as limits of sums", "Reduction formulae"],
    },
    {
      name: "Area Under The Curves",
      topics: ["Area between a curve and an axis", "Area between two curves", "Parametric areas", "Applications"],
    },
    {
      name: "Differential Equations",
      topics: ["Order & degree", "Variable separable", "Linear differential equations", "Applications"],
    },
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

/**
 * Loose key so "Units & Measurements", "units and measurement" and
 * "UNITS-AND-MEASUREMENTS" all match. A leading article is dropped too, so
 * "The p-Block Elements" (the NCERT title) is the same key as "p-Block
 * Elements".
 */
function chapterKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^the\s+/, "");
}

/** "elements" and "element" should not be two different chapters. */
function singular(value: string): string {
  return value.replace(/s\b/g, "");
}

/**
 * The chapter names this app used before it followed the source list. Files
 * written against the old names still import: each one is mapped onto the single
 * chapter that now covers it. Names that split into two (or more) chapters are
 * in `AMBIGUOUS_CHAPTERS` instead, where the message names the parts.
 */
export const LEGACY_CHAPTER_ALIASES: Record<Subject, Record<string, string>> = {
  Physics: {
    "units and measurements": "Units & Measurements",
    "work energy and power": "Work Power & Energy",
    "oscillations": "Simple Harmonic Motion",
    "electric charges and fields": "Electrostatics",
    "electrostatic potential and capacitance": "Electrostatics",
    "moving charges and magnetism": "Magnetic Effect of Current",
    "magnetism and matter": "Magnetic Properties of Matter",
    "ray optics": "Geometrical Optics",
    "atoms": "Atoms and Nuclei",
    "nuclei": "Atoms and Nuclei",
    "dual nature of matter and radiation": "Dual Nature of Radiation",
    "semiconductors": "Semiconductor",
    "rotational motion and rigid body dynamics": "Rotational Motion",
    "electronic devices": "Semiconductor",
    "semiconductor devices": "Semiconductor",
    "semiconductors and electronic devices": "Semiconductor",
  },
  Chemistry: {
    "some basic concepts in chemistry": "Some Basic Concepts of Chemistry",
    "atomic structure": "Structure of Atom",
    "chemical bonding and molecular structure": "Chemical Bonding & Molecular Structure",
    "chemical thermodynamics": "Thermodynamics",
    "chemical kinetics": "Chemical Kinetics and Nuclear Chemistry",
    "classification of elements and periodicity in properties": "Periodic Table & Periodicity",
    "d and f block elements": "d and f Block Elements",
    "purification and characterisation of organic compounds": "Practical Organic Chemistry",
    "basic principles of organic chemistry": "Basics of Organic Chemistry",
    "organic compounds containing halogens": "Haloalkanes and Haloarenes",
    "organic compounds containing nitrogen": "Compounds Containing Nitrogen",
    "principles related to practical chemistry": "Salt Analysis",
  },
  Mathematics: {
    sets: "Sets and Relations",
    "quadratic equations": "Quadratic Equation and Inequalities",
    matrices: "Matrices and Determinants",
    determinants: "Matrices and Determinants",
    "limit continuity and differentiability": "Limits, Continuity and Differentiability",
    "straight lines": "Straight Lines and Pair of Straight Lines",
    "three dimensional geometry": "3D Geometry",
    "trigonometric ratios and identities": "Trigonometric Ratio and Identities",
  },
};

/**
 * Textbook (NCERT) and past-paper titles that mean exactly one chapter here.
 *
 * The word comparison bridges filler ("Some Basic Concepts of Chemistry" for
 * "…in Chemistry") but not different words: NCERT prints "Structure of Atom",
 * this list says "Structure of Atom" too now, while "Amines" is filed as
 * "Compounds Containing Nitrogen". Those are the names below.
 *
 * Only a title that means *one* chapter belongs here. A title that covers two of
 * ours goes in `AMBIGUOUS_CHAPTERS` instead, where it still gets a hint.
 */
export const TEXTBOOK_CHAPTER_ALIASES: Record<Subject, Record<string, string>> = {
  Physics: {
    emi: "Electromagnetic Induction",
    "centre of mass and collision": "Center of Mass and Collision",
  },
  Chemistry: {
    amines: "Compounds Containing Nitrogen",
    "organic chemistry some basic principles and techniques": "Basics of Organic Chemistry",
    "practical organic chemistry": "Practical Organic Chemistry",
  },
  Mathematics: {
    "3 d geometry": "3D Geometry",
    "trigonometric functions": "Trigonometric Ratio and Identities",
    "trigonometric ratio and identites": "Trigonometric Ratio and Identities",
    "limits and derivatives": "Limits, Continuity and Differentiability",
  },
};

/**
 * Names that are real, but cover more than one chapter here, with the chapters
 * each one covers. They are never resolved by guesswork — picking one half would
 * silently misfile half a file — so the import is refused and the message names
 * the chapters the file has to be split into.
 */
export const AMBIGUOUS_CHAPTERS: Record<Subject, Record<string, string[]>> = {
  Physics: {
    Kinematics: ["Motion in a Straight Line", "Motion in a Plane", "Vector Algebra"],
    Optics: ["Geometrical Optics", "Wave Optics"],
    "Oscillations and Waves": ["Simple Harmonic Motion", "Waves"],
    "Mechanical Properties of Solids and Fluids": [
      "Mechanical Properties of Solids",
      "Mechanical Properties of Fluids",
    ],
    "Electromagnetic Induction and Alternating Currents": ["Electromagnetic Induction", "Alternating Current"],
    "Magnetic Effects of Current and Magnetism": ["Magnetic Effect of Current", "Magnetic Properties of Matter"],
  },
  Chemistry: {
    "Redox Reactions and Electrochemistry": ["Redox Reactions", "Electrochemistry"],
    Equilibrium: ["Chemical Equilibrium", "Ionic Equilibrium"],
    "Organic Compounds Containing Oxygen": ["Alcohols, Phenols and Ethers", "Aldehydes, Ketones and Carboxylic Acids"],
  },
  Mathematics: {
    Trigonometry: [
      "Trigonometric Ratio and Identities",
      "Trigonometric Equations",
      "Inverse Trigonometric Functions",
      "Properties of Triangle",
      "Height and Distance",
    ],
    "Sets, Relations and Functions": ["Sets and Relations", "Functions"],
    "Relations and Functions": ["Sets and Relations", "Functions"],
    "Complex Numbers and Quadratic Equations": ["Complex Numbers", "Quadratic Equation and Inequalities"],
    "Integral Calculus": ["Indefinite Integrals", "Definite Integration", "Area Under The Curves"],
    "Conic Sections": ["Parabola", "Ellipse", "Hyperbola"],
  },
};

/** Every accepted spelling, keyed by `chapterKey` so case/punctuation/plurals/lookups all agree. */
const ALIAS_INDEX: Record<Subject, Map<string, string>> = {
  Physics: new Map(),
  Chemistry: new Map(),
  Mathematics: new Map(),
};

/** The same spellings, kept as words so "Structure of the Atom" also resolves. */
const ALIAS_WORDS: Record<Subject, { written: string; target: string }[]> = {
  Physics: [],
  Chemistry: [],
  Mathematics: [],
};

for (const subject of SUBJECT_ORDER) {
  for (const table of [LEGACY_CHAPTER_ALIASES[subject], TEXTBOOK_CHAPTER_ALIASES[subject]]) {
    for (const [written, canonical] of Object.entries(table)) {
      const key = chapterKey(written);
      ALIAS_INDEX[subject].set(key, canonical);
      ALIAS_INDEX[subject].set(singular(key), canonical);
      ALIAS_WORDS[subject].push({ written, target: canonical });
    }
  }
}

/** The chapters a two-chapter name stands for, or null when the name is fine. */
export function ambiguousChapters(subject: Subject, chapter: string): string[] | null {
  const needle = chapterKey(chapter);
  if (!needle) return null;
  for (const [written, parts] of Object.entries(AMBIGUOUS_CHAPTERS[subject])) {
    const key = chapterKey(written);
    if (key === needle || singular(key) === singular(needle)) return parts;
  }
  return null;
}

export function isAmbiguousChapter(subject: Subject, chapter: string): boolean {
  return ambiguousChapters(subject, chapter) !== null;
}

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

/** Same words, different filler: "Some Basic Concepts of Chemistry" ~ "…in Chemistry". */
function wordsFit(query: Set<string>, candidate: string): boolean {
  const candidateWords = new Set(meaningfulWords(candidate));
  if (!candidateWords.size) return false;
  return query.size <= candidateWords.size
    ? isSubset(query, candidateWords)
    : isSubset(candidateWords, query);
}

export function canonicalChapter(subject: Subject, chapter: string): string | null {
  const needle = chapterKey(chapter);
  if (!needle) return null;
  const chapters = SYLLABUS[subject];
  const exact = chapters.find((c) => chapterKey(c.name) === needle);
  if (exact) return exact.name;

  const alias = ALIAS_INDEX[subject].get(needle) ?? ALIAS_INDEX[subject].get(singular(needle));
  if (alias) return alias;

  // A name that covers two chapters ("Optics", "Atoms and Nuclei",
  // "Electrostatics") is refused here, before any fuzzy step could pick a side.
  if (isAmbiguousChapter(subject, chapter)) return null;

  // "Units and Measurement" (singular) or "Units & Measurements" both hit "Units and Measurements".
  const nearMiss = chapters.find((c) => singular(chapterKey(c.name)) === singular(needle));
  if (nearMiss) return nearMiss.name;

  // Wording differences that leave the same words behind: "Some Basic Concepts
  // of Chemistry" for "…in Chemistry", "Chemical Bonding" for "Chemical Bonding
  // and Molecular Structure", "Structure of the Atom" for "Structure of Atom".
  // Only accepted when exactly one chapter fits, so shorthand like "Optics"
  // still cannot pick a side.
  const words = new Set(meaningfulWords(chapter));
  if (!words.size) return null;
  const targets = new Set<string>();
  for (const c of chapters) if (wordsFit(words, c.name)) targets.add(c.name);
  for (const alias of ALIAS_WORDS[subject]) if (wordsFit(words, alias.written)) targets.add(alias.target);
  return targets.size === 1 ? [...targets][0] : null;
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

/**
 * Human message for an unreadable chapter, with suggestions when we have them.
 * A name that covers two chapters says so, because the fix is to split the file.
 */
export function chapterError(subject: Subject, chapter: string): string {
  const parts = ambiguousChapters(subject, chapter);
  if (parts) {
    return `"${chapter}" covers more than one ${subject} chapter (${parts.join(", ")}) — put one chapter per file`;
  }
  const suggestions = suggestChapters(subject, chapter);
  const base = `"${chapter}" is not a chapter for ${subject}`;
  return suggestions.length ? `${base}. Did you mean: ${suggestions.join(", ")}?` : base;
}

export function chapterTopics(subject: Subject, chapter: string): string[] {
  const hit = SYLLABUS[subject].find((c) => c.name.toLowerCase() === chapter.toLowerCase());
  return hit?.topics ?? [];
}
