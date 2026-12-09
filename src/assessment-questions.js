// Wellbeing assessment: question bank and scoring.
//
// The statements are reproduced word for word from the original assessment
// (numbered Q2 to Q104 in the original; clients see them as 1 to 103). Each answer is scored 0 to 4:
//   Strongly agree 4, Agree 3, Neutral 2, Disagree 1, Strongly disagree 0.
// Reverse-scored statements (negatively worded) flip that, so Strongly disagree earns 4.
// Area score = points earned / (4 x questions in the area), as a percentage.
// Overall score = all points earned / (4 x all questions), pooled across areas.

export const SCALE = [
  { value: 4, label: 'Strongly agree' },
  { value: 3, label: 'Agree' },
  { value: 2, label: 'Neutral' },
  { value: 1, label: 'Disagree' },
  { value: 0, label: 'Strongly disagree' }
];

export const REVERSED = new Set([4, 10, 11, 24, 42, 43, 46, 48, 49, 50, 58, 61, 63, 65, 66, 72, 74, 76, 81, 85, 96]);

export const AREAS = [
  {
    id: 'life', name: 'Life Evaluation',
    questions: [
      [2, 'I’m excited about my future.'],
      [3, 'I have a lot to look forward to.'],
      [4, 'I often feel sad.'],
      [5, 'I feel great about my life right now.'],
      [6, 'I am happy with everything I’ve accomplished in my life so far.'],
      [7, 'I am crystal clear about what is important to me in my life.'],
      [8, 'If today was the last day of my life, I would be fully satisfied with how it turned out.'],
      [9, 'I take time to appreciate the little things in life.'],
      [10, 'I am disappointed with myself and where I am in life.'],
      [11, 'If today was the last day of my life, I would have many regrets.'],
      [12, 'I feel grateful for almost all of my life experiences.'],
      [13, 'I have many things I can’t wait to accomplish in my life.']
    ]
  },
  {
    id: 'work', name: 'Work',
    questions: [
      [14, 'I am constantly learning new things.'],
      [15, 'I keep getting better at my work.'],
      [16, 'I make it a priority to do the kind of work that I love.'],
      [17, 'I find meaning and purpose in my work.'],
      [18, 'Overall I feel that my life has an important purpose.'],
      [19, 'I have a mentor or someone in my life that encourages my development'],
      [20, 'I get to use my natural talents on a daily basis.'],
      [21, 'When I reflect on the past year, I’ve accomplished almost everything I set out to accomplish.'],
      [22, 'I am fully aware of the things I do best.'],
      [23, 'I have the necessary tools and resources to do my best work.'],
      [24, 'I don\'t feel excited about the work I do on a daily basis.'],
      [25, 'I spend most of my time doing things that I find fulfilling.'],
      [26, 'My boss or business partner treats me like an equal.'],
      [27, 'I have a great relationship with my boss or business partner.'],
      [28, 'My boss or business partner cares a lot about my opinions.'],
      [29, 'I have great relationships with several people I work with.'],
      [30, 'The people I work with are highly competent and do great work.']
    ]
  },
  {
    id: 'relationships', name: 'Relationships',
    questions: [
      [31, 'I have a great deal of love in my life.'],
      [32, 'Nothing is more important to me than the people in my life.'],
      [33, 'I have at least 5 very close friends who I can count on.'],
      [34, 'The people in my life make me feel empowered.'],
      [35, 'My relationship with my significant other, or best friend is as strong as it can be.'],
      [36, 'The people who are closest to me help me be a better person.'],
      [37, 'I have at least one friend that encourages me to be healthy.'],
      [38, 'The people in my life bring me a lot of joy and laughter.'],
      [39, 'I have people in my life who I can count on to be there for me if I need help or support.'],
      [40, 'I make it a priority to spend quality time with the people who are important to me.'],
      [41, 'I interact with several people throughout my day.'],
      [42, 'I don’t have enough time to spend with the people I love.'],
      [43, 'On a daily basis, I generally feel lonely.'],
      [44, 'I am a positive role model for the people in my life.'],
      [45, 'Overall, I am satisfied with the quality of the relationships in my life.'],
      [46, 'I don’t have many positive influences in my life.']
    ]
  },
  {
    id: 'money', name: 'Money',
    questions: [
      [47, 'I have enough money to cover my basic needs.'],
      [48, 'I frequently stress about how much money I have.'],
      [49, 'I don’t believe I’m paid enough for the work I do.'],
      [50, 'I have been struggling to pay my bills.'],
      [51, 'I have enough money to do the things that I want to.'],
      [52, 'I feel financially free.'],
      [53, 'I know how to manage my money effectively or I have someone who helps me.'],
      [54, 'I have a process in place to make sure my bills are paid on time.'],
      [55, 'I have set up an automated system for saving my money.'],
      [56, 'I feel that my financial future is bright.'],
      [57, 'My money is managed in a way that gives me peace of mind.'],
      [58, 'I buy things I know I don’t need.'],
      [59, 'I spend generously on people I love.'],
      [60, 'I focus on spending money on experiences that give me a great deal of joy or fulfillment.'],
      [61, 'When I want something, I need to have it right away.'],
      [62, 'I donate at least 10% of my income.'],
      [63, 'I tend to feel like I never have enough.']
    ]
  },
  {
    id: 'body', name: 'Body',
    questions: [
      [64, 'I rarely feel tired or sluggish.'],
      [65, 'I have trouble maintaining focus.'],
      [66, 'I often feel stressed.'],
      [67, 'I never smoke.'],
      [68, 'I am happy with my physical appearance.'],
      [69, 'I have enough energy to do what I want on a daily basis.'],
      [70, 'Most people I know consider me to be a very healthy person.'],
      [71, 'Most of the foods I eat are unprocessed, whole foods.'],
      [72, 'I eat out, or order takeout more than 3 times per week.'],
      [73, 'I get 7-8 hours of sleep almost every night.'],
      [74, 'I have trouble falling asleep.'],
      [75, 'I workout at a high level of intensity at least 4 times per week.'],
      [76, 'I have health problems that prevent me from doing the things I want.'],
      [77, 'I have great posture.'],
      [78, 'I am one of the healthiest people I know.'],
      [79, 'I make my physical health a top priority.'],
      [80, 'I eat at least 5 servings of fruit and vegetables almost every day.'],
      [81, 'I am sitting the majority of my day.']
    ]
  },
  {
    id: 'community', name: 'Community',
    questions: [
      [82, 'I make it a priority to spend time outdoors.'],
      [83, 'My city or community is a perfect place for me.'],
      [84, 'My commute to work is about 30 minutes or less.'],
      [85, 'My commute is usually stressful for me.'],
      [86, 'I leverage the people and resources of my community and extended network.'],
      [87, 'The community I live in is perfect for my lifestyle.'],
      [88, 'I am proud the community or city I live in.'],
      [89, 'I believe the community I live in is getting better.'],
      [90, 'I trust my neighbors.'],
      [91, 'The neighbors in my community make an effort to get to know one another.'],
      [92, 'I have easy access to healthy food.'],
      [93, 'The area where I live enables me to participate in the things I’m passionate about.'],
      [94, 'I volunteer my time on a monthly basis.'],
      [95, 'I go out of my way to do kind things for others.'],
      [96, 'I don’t have enough time to help other people.'],
      [97, 'I attend community and social events to grow my network.'],
      [98, 'I actively look for ways to explore my interests.'],
      [99, 'In general, I am part of a group of people where I feel accepted.'],
      [100, 'There are parks and green spaces within walking distance of where I live.'],
      [101, 'The air is clean in the area I live.'],
      [102, 'I have access to clean and fresh drinking water.'],
      [103, 'I feel safe in my community, even at night.'],
      [104, 'My house or apartment is perfect for me and my family.']
    ]
  }
];

export const ALL_QUESTIONS = AREAS.flatMap(a => a.questions.map(([n]) => n));

// Clients see the statements numbered 1 to 103. Answers are still stored under
// the original numbers (2 to 104), so past spreadsheets line up.
export const DISPLAY_NO = new Map(ALL_QUESTIONS.map((n, i) => [n, i + 1]));

// What each area covers, in plain words, for the insights page.
export const AREA_ABOUT = {
  life: 'How you see your life as a whole: optimism about the future, satisfaction with what you have done so far, gratitude, and clarity about what matters to you.',
  work: 'Purpose and growth in how you spend your days: learning, using your strengths, having the tools you need, and your relationships with the people you work with.',
  relationships: 'The people in your life: love, close friendships, support you can count on, time with the people who matter, and loneliness.',
  money: 'Security and peace of mind with money: covering your needs, financial stress, the systems you have in place, and whether your spending and giving reflect what matters to you.',
  body: 'Your physical health and energy: tiredness, stress, focus, sleep, food, movement, and health problems that get in the way.',
  community: 'Where you live and how you take part in it: safety, clean air and water, green space, access to healthy food, neighbors, belonging, and giving your time to others.'
};

// Two decimals, with an exact half rounded to the even digit (90.625 -> 90.62),
// which is how the original assessment reports rounded.
function round2(x) {
  const y = x * 100, f = Math.floor(y), d = y - f;
  const r = Math.abs(d - 0.5) < 1e-9 ? (f % 2 === 0 ? f : f + 1) : Math.round(y);
  return r / 100;
}

// answers: { [questionNumber]: 0..4 } where 4 = Strongly agree, as chosen.
// Returns null if any answer is missing or out of range.
export function score(answers) {
  let earned = 0, possible = 0;
  const areas = [];
  for (const a of AREAS) {
    let pts = 0;
    for (const [n] of a.questions) {
      const v = Number(answers[n]);
      if (!Number.isInteger(v) || v < 0 || v > 4) return null;
      pts += REVERSED.has(n) ? 4 - v : v;
    }
    const max = 4 * a.questions.length;
    earned += pts; possible += max;
    areas.push({ id: a.id, name: a.name, points: pts, max, percent: round2(pts / max * 100) });
  }
  return { areas, points: earned, max: possible, overall: round2(earned / possible * 100) };
}
