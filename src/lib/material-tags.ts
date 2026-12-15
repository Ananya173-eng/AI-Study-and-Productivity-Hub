/**
 * Derives relevant, topic-focused tags from a PDF's title and extracted content
 * instead of falling back to generic tags like "Study Material" or noisy filename parts.
 */

interface TopicRule {
  tag: string;
  patterns: RegExp[];
  minMatches?: number;
}

const TOPIC_RULES: TopicRule[] = [
  // Data Analytics & Big Data
  { tag: 'Data Analytics', patterns: [/\bdata analytics\b/i, /\bexploratory data analysis\b/i, /\bdescriptive statistics\b/i] },
  { tag: 'Hadoop & MapReduce', patterns: [/\bmapreduce\b/i, /\bhadoop\b/i, /\bhdfs\b/i, /\byarn\b/i] },
  { tag: 'Hive & HBase', patterns: [/\bhive\b/i, /\bhbase\b/i, /\bapache pig\b|\bpig latin\b/i], minMatches: 2 },
  { tag: 'Data Visualization', patterns: [/\bdata visualization\b/i, /\bscatter plot\b/i, /\bheat map\b/i, /\bhistogram\b/i] },
  { tag: 'R Programming', patterns: [/\bintroduction to r\b/i, /\br graphical user interface\b|\br gui\b/i, /\br shiny\b/i, /\br console\b/i] },

  // Artificial Intelligence
  { tag: 'Artificial Intelligence', patterns: [/\bartificial intelligence\b/i, /\bmulti-agent\b/i, /\bbcs701\b/i] },
  { tag: 'NLP', patterns: [/\bnatural language processing\b/i, /\bnlp\b/i] },
  { tag: 'Machine Translation', patterns: [/\bmachine translation\b/i] },
  { tag: 'Information Retrieval', patterns: [/\binformation retrieval\b/i] },
  { tag: 'Robotics', patterns: [/\brobotics\b/i, /\bperception,?\s*planning/i] },
  { tag: 'Speech Recognition', patterns: [/\bspeech recognition\b/i] },

  // Software Project Management
  { tag: 'Software Project Mgmt', patterns: [/\bsoftware project management\b/i, /\bunit-0?1\s*\(spm\)|\bspm\b/i] },
  { tag: 'Project Planning', patterns: [/\bstep\s*wise project planning\b/i, /\bproject planning\b/i] },
  { tag: 'Risk Evaluation', patterns: [/\brisk evaluation\b/i, /\brisk management\b/i] },
  { tag: 'Resource Management', patterns: [/\bproject resource management\b/i, /\bportfolio management\b/i] },

  // Machine Learning
  { tag: 'Machine Learning', patterns: [/\bmachine learning\b/i, /\bmlt\b/i, /\binductive bias\b/i] },
  { tag: 'Decision Trees', patterns: [/\bdecision tree\b/i] },
  { tag: 'ID3 & Entropy', patterns: [/\bid-?3\b/i, /\bentropy\b/i, /\binformation gain\b/i] },
  { tag: 'KNN & Instance Learning', patterns: [/\bk-?nearest neighbour\b|\bk-?nearest neighbor\b|\bknn\b/i, /\binstance\s*-\s*based learning\b/i] },

  // DBMS
  { tag: 'DBMS', patterns: [/\bdbms\b/i, /\bdatabase management system\b/i] },
  { tag: 'SQL', patterns: [/\bsql\b/i, /\bsub-?quer(?:y|ies)\b/i, /\brelational algebra\b/i] },
  { tag: 'Normalization', patterns: [/\bnormalization\b/i, /\b1nf\b|\b2nf\b|\b3nf\b|\bbcnf\b/i] },
  { tag: 'ACID Transactions', patterns: [/\bacid\b/i, /\btransaction\b/i, /\bconcurrency control\b/i] },
  { tag: 'NoSQL', patterns: [/\bnosql\b/i] },

  // Constitution of India
  { tag: 'Constitution of India', patterns: [/\bconstitution of india\b/i, /\bcoi\b/i, /\bbnc501\b|\bbnc601\b/i] },
  { tag: 'Election Commission', patterns: [/\belection commission\b/i, /\belectoral process\b/i] },
  { tag: 'Emergency Provisions', patterns: [/\bemergency provisions\b/i, /\btypes of emergency\b/i] },
  { tag: 'Constitutional Amendments', patterns: [/\bamendment of the constitution\b/i] },

  // Computer Networks
  { tag: 'Computer Networks', patterns: [/\bcomputer network/i, /\bnetwork topologies\b/i] },
  { tag: 'OSI Model', patterns: [/\bosi reference model\b|\bosi model\b/i, /\bseven layers\b/i] },
  { tag: 'TCP/IP', patterns: [/\btcp\/ip\b/i] },
  { tag: 'Network Protocols', patterns: [/\bnetworking protocols\b|\bhttp\b|\bdns\b|\bdhcp\b/i] },
  { tag: 'Topologies & Devices', patterns: [/\bnetwork devices\b/i, /\btransmission media\b/i] },

  // General academic fallback topics
  { tag: 'Distributed Systems', patterns: [/\bdistributed system/i, /\bcap theorem\b/i, /\bconsensus\b/i] },
  { tag: 'Operating Systems', patterns: [/\boperating system/i, /\bsemaphore\b/i, /\bdeadlock\b/i] },
  { tag: 'Algorithms', patterns: [/\bdijkstra\b/i, /\bbellman-ford\b/i, /\bdynamic programming\b/i] },
  { tag: 'Biochemistry & Metabolism', patterns: [/\bglycolysis\b/i, /\bkrebs cycle\b/i, /\bcellular respiration\b/i, /\batp\b/i] },
  { tag: 'Linear Algebra', patterns: [/\beigenvalue/i, /\bsingular value decomposition\b|\bsvd\b/i, /\bmatrix\b/i] },
];

const NOISY_WORDS = new Set([
  'pdf', 'notes', 'note', 'unit', 'part', 'one', 'shot', 'full', 'by', 'the', 'and', 'for',
  'with', 'from', 'into', 'this', 'that', 'page', 'pages', 'lecture', 'lec', 'aktu',
  'coreconcepts', 'engineering', 'bymultiatoms', 'ctcedu', 'study', 'material', 'document',
]);

export function isGenericOrNoisyTagList(tags?: string[]): boolean {
  if (!Array.isArray(tags) || tags.length === 0) return true;
  if (tags.length === 1 && tags[0].toLowerCase() === 'study material') return true;
  const noisyHits = tags.filter((t) => NOISY_WORDS.has(t.toLowerCase().trim())).length;
  return noisyHits >= Math.ceil(tags.length / 2);
}

export function extractRelevantMaterialTags(title: string, content: string): string[] {
  const sample = `${title}\n${(content || '').slice(0, 100000)}`;
  const matched: string[] = [];

  for (const rule of TOPIC_RULES) {
    const hitCount = rule.patterns.reduce((acc, rx) => (rx.test(sample) ? acc + 1 : acc), 0);
    if (hitCount >= (rule.minMatches || 1) && !matched.includes(rule.tag)) {
      matched.push(rule.tag);
      if (matched.length >= 4) break;
    }
  }

  if (matched.length > 0) {
    return matched;
  }

  // Fallback: extract clean meaningful words from title (excluding noisy tokens & hashes)
  const cleanTitleWords = title
    .replace(/\.[^.]+$/, '')
    .split(/[^a-zA-Z0-9+/#]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !/^[0-9a-f]{6,}$/i.test(w) && !/^\d+$/.test(w) && !NOISY_WORDS.has(w.toLowerCase()));

  const uniqueTitleTags = Array.from(new Set(cleanTitleWords)).slice(0, 3);
  return uniqueTitleTags.length > 0 ? uniqueTitleTags : ['Lecture Notes'];
}
