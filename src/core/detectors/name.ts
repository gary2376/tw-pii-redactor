import type { Candidate } from './types.ts';
import { DocumentPage } from './document-evidence.ts';
import { detectAddresses } from './address.ts';
import { detectPhones } from './phone.ts';
import { BOUNDED_LABEL_GAP, candidate, captureRange, forEachCapture, labelValueGap, spacedLabel, splitLines, withoutBlanks } from './utils.ts';

const COMMON_SURNAME = '趙錢孫李周吳鄭王馮陳褚衛蔣沈韓楊朱秦尤許何呂施張孔曹嚴華金魏陶姜戚謝鄒喻柏水竇章雲蘇潘葛奚范彭郎魯韋昌馬苗鳳花方俞任袁柳鮑史唐費廉岑薛雷賀倪湯滕殷羅畢郝鄔安常樂于時傅皮卞齊康伍余元卜顧孟平黃和穆蕭尹姚邵湛汪祁毛禹狄米貝明臧計伏成戴宋茅龐熊紀舒屈項祝董梁杜阮藍閔席季麻強賈路婁危江童顏郭梅盛林鍾徐邱駱高夏蔡田樊胡凌霍虞萬支柯管盧莫柯房裘繆解應宗丁宣鄧郁單杭洪包左石崔吉龔程嵇邢裴陸榮翁荀羊惠甄曲封芮儲靳汲邴糜松井段富巫烏焦巴弓牧隗山谷車侯宓蓬全郗班仰秋仲伊宮寧仇欒暴甘鈄厲戎祖武符劉景詹束龍葉幸司韶黎喬蒼雙聞莘黨翟譚貢勞逄姬申扶堵冉宰酈雍卻璩桑桂濮牛壽通邊扈燕冀郟浦尚農溫別莊晏柴瞿閻連習艾魚容向古易慎戈廖庾終暨居衡步都耿滿弘匡國文寇廣祿闕東歐利蔚越夔隆師鞏厙聶晁勾敖融冷訾辛闞那簡饒空曾毋沙乜養鞠須豐巢關蒯相查後荊紅游竺權逯蓋益桓公';
const NAME_FOLLOWING_CONTEXT = '(?:電話|手機|身分|地址|帳|的|你|您|說|要|在|於|是|有|請|回|將|已)';
const NAME_STOP_WORD = '(?:今天|明天|昨天|現在|现在|剛剛|刚刚|已經|已经|正在|準備|准备|要|請假|请假|開會|开会|出差|離開|离开|下班|上課|上课)';
const NAME_END = `(?=[，,。、；;（(]|$|${NAME_STOP_WORD}|[ \\t\\u3000]{0,2}${NAME_FOLLOWING_CONTEXT}|\\r?\\n|[ \\t\\u3000](?![\\p{Script=Han}]))`;
const TITLE = '(?:營長|营长|連長|连长|經理|经理|主管|主任|店長|店长|負責人|负责人|專員|专员|先生|小姐|老師|老师|醫師|医师)';
const SUFFIX_TITLE = '(?:營長|营长|連長|连长|經理|经理|先生|小姐|老師|老师|醫師|医师)';
const STRONG_PREFIX_TITLE = '(?:營長|营长|連長|连长)';
const NAME_VALUE = `[\\p{Script=Han}](?:${BOUNDED_LABEL_GAP}[\\p{Script=Han}]){1,3}?`;
const PROFESSION_WORDS = '程式|程序|設計|设计|專案|项目|產品|产品|業務|业务|客服|工程';
const NON_NAME_FRAGMENT = new RegExp(`${NAME_STOP_WORD}|^(?:${PROFESSION_WORDS}|國文$|国文$)`, 'u');
const NAME_LABELS = ['賣家姓名', '卖家姓名', '買家姓名', '买家姓名', '收件人', '姓名', '戶名', '户名', '聯絡人', '联系人', '寄件人', '我叫', '本人'];
const LABEL_NAME_PATTERN = new RegExp(`(?:${NAME_LABELS.map(spacedLabel).join('|')})${labelValueGap()}(${NAME_VALUE})${NAME_END}`, 'gud');
/** 買家 and 賣家 also head status lines (`買家取件成功`), so what follows must start like a surname and must not read as a status phrase. */
const ROLE_LABELS = ['買家', '买家', '卖家', '賣家'];
const ROLE_NAME_PATTERN = new RegExp(`(?:${ROLE_LABELS.join('|')})${labelValueGap()}(${NAME_VALUE})${NAME_END}`, 'gud');
const STATUS_PHRASE = /已|未|待|成功|失[敗败]|取[件貨货]|[出發发][貨货]|付款|完成|取消|[到收][貨货]|配送|退[貨货款]|寄出|送[達达]|等待|確認|确认/;
const startsLikeSurname = (value: string): boolean => COMMON_SURNAME.includes(value[0] ?? '');
/** A household register prints 名, 父, 母 and 配偶 as the first word of a line; OCR often loses the 姓 or 配 and the colon stays. */
const FAMILY_LABEL_PATTERN = new RegExp(`^[ \\t\\u3000]{0,3}(?:名|父|母|偶|配[ \\t\\u3000]?偶)[ \\t\\u3000]{0,2}[：:][ \\t\\u3000]{0,2}(${NAME_VALUE})${NAME_END}`, 'gmud');
/** The back of an ID card prints 父 and 母 on one line and 配偶 with 役別 on the next, with no colon; each value is one OCR token of 2 to 4 characters. */
const ID_BACK_NAME = '\\p{Script=Han}{2,4}';
const ID_BACK_END = '(?=[ \\t\\u3000]|$|母|役[別别])';
const ID_BACK_PATTERNS = [
  new RegExp(`^[ \\t\\u3000]{0,3}父[ \\t\\u3000]{0,2}(${ID_BACK_NAME})${ID_BACK_END}`, 'gmud'),
  new RegExp(`^[ \\t\\u3000]{0,3}(?:父[^\\n]{2,8}?)?母[ \\t\\u3000]{0,2}(${ID_BACK_NAME})${ID_BACK_END}`, 'gmud'),
  new RegExp(`^[ \\t\\u3000]{0,3}配[偶耦][ \\t\\u3000]{0,2}(${ID_BACK_NAME})${ID_BACK_END}`, 'gmud'),
];
const STRONG_TITLE_PATTERN = new RegExp(`${TITLE}${labelValueGap('[：:]')}(${NAME_VALUE})${NAME_END}`, 'gud');
const TITLE_BEFORE_PATTERN = new RegExp(`${STRONG_PREFIX_TITLE}${BOUNDED_LABEL_GAP}([${COMMON_SURNAME}](?:${BOUNDED_LABEL_GAP}[\\p{Script=Han}]){1,3}?)${NAME_END}`, 'gud');
const TITLE_AFTER_PATTERN = new RegExp(`([${COMMON_SURNAME}](?:${BOUNDED_LABEL_GAP}[\\p{Script=Han}]){1,2})${BOUNDED_LABEL_GAP}${SUFFIX_TITLE}`, 'gud');

const TITLE_ENDINGS = '長官師員理任生書監士授管';
/** A contact-list line: an optional title of up to five characters ending in a title character, then a 2 to 4 character name. The lazy title picks the longest name. */
const EMOJI_UNIT = '(?:[0-9#*]\\uFE0F?\\u20E3|[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\p{Regional_Indicator}\\uFE0F\\u200D\\u{E0020}-\\u{E007F}])';
const CONTACT_LINE_TAIL = `(?:[ \\t\\u3000]{0,2}(?:(?:上午|下午|AM|PM|am|pm)?[ ]?\\d{1,2}[:：]\\d{2}|(${EMOJI_UNIT}{1,48})))?`;
const MAX_TAIL_EMOJI = 6;
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const emojiCount = (value: string): number => graphemes
  ? [...graphemes.segment(value)].length
  : [...value.replace(/\u200D./gu, '').replace(/\p{Regional_Indicator}{2}/gu, '\u{1F3F4}').replace(/[\uFE0F\u20E3\p{Emoji_Modifier}\u{E0020}-\u{E007F}]/gu, '')].length;
const CONTACT_LINE = new RegExp(`^[ \\t\\u3000]{0,2}(?:\\p{Script=Han}{0,4}?[${TITLE_ENDINGS}][ \\t\\u3000]?)?(\\p{Script=Han}{2,4})${CONTACT_LINE_TAIL}[ \\t\\u3000]{0,2}$`, 'ud');
const BUSINESS_WORDS = '茶行|茶坊|茶館|咖啡|診所|藥局|藥房|餐廳|餐館|商行|企業|企业|工作室|書店|書局|早餐|飲料|麵店|麵館|便當|商店|超商|銀行|醫院|學校|工廠|工坊|實業|貿易|行號|旅行社|批發|修車|洗衣|美髮|髮廊';
const NOT_A_CONTACT_NAME = new RegExp(`^[^${COMMON_SURNAME}]|${BUSINESS_WORDS}|[路街巷弄號樓區市縣鄉鎮村里]|電話|手機|號碼|專線|客服|聯絡|聯繫|地址|姓名|公司|部門|時間|日期|備註|說明|總機|分機|窗口|信箱|網址|${NAME_STOP_WORD}`, 'u');

function collect(text: string, expression: RegExp, reason: string, accepts: (name: string) => boolean = () => true): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, expression, 24, (value, start, end) => {
    const compacted = withoutBlanks(value);
    if (NON_NAME_FRAGMENT.test(compacted) || !/^[\p{Script=Han}]{2,4}$/u.test(compacted) || !accepts(compacted)) return;
    found.push(candidate('name', start, end, 0.56, reason, 'context'));
  });
  return found;
}

/** Colon-less family labels are read only on a page already confirmed as the back of an ID card. */
function detectIdBackNames(text: string): Candidate[] {
  const found = ID_BACK_PATTERNS.flatMap((expression) => collect(text, expression, '證件頁面上父、母、配偶標籤後的 2–4 個中文字；低信心建議'));
  return found.length > 0 && new DocumentPage(text.split('\n')).assess().confirmed === 'idCardBack' ? found : [];
}

/** A roster prints each person as a title-and-name line directly above a line holding that person's number. */
function detectNamesAbovePhones(text: string): Candidate[] {
  const found: Candidate[] = [];
  const lines = splitLines(text);
  lines.forEach((line, index) => {
    const next = lines[index + 1];
    if (!next) return;
    const match = CONTACT_LINE.exec(line.text);
    const range = match && captureRange(match, 1);
    const name = match?.[1];
    if (!range || !name || NOT_A_CONTACT_NAME.test(name)) return;
    if (match[2] !== undefined && emojiCount(match[2]) > MAX_TAIL_EMOJI) return;
    if (detectPhones(next.text).length === 0 && !isAddressLine(next.text)) return;
    found.push(candidate('name', line.start + range[0], line.start + range[1], 0.5, '電話號碼或地址正上方一行的職稱加 2–4 個中文字；名冊或收件資訊版面，低信心建議', 'loose'));
  });
  return found;
}

/** A line that opens with an address: the address, with its store name if any, starts at the first character. */
const isAddressLine = (line: string): boolean => {
  const first = line.search(/\S/);
  return first >= 0 && detectAddresses(line).some((address) => address.start <= first);
};

const NAME_BEFORE_PHONE = /^[ \t\u3000]{0,2}(\p{Script=Han}{2,4})[ \t\u3000|,，、/]{0,2}$/u;

/** A receiver line prints the name first and the number right after it on the same line. */
function detectNamesBesidePhones(text: string): Candidate[] {
  const found: Candidate[] = [];
  for (const line of splitLines(text)) {
    const [phone] = detectPhones(line.text);
    const match = phone && NAME_BEFORE_PHONE.exec(line.text.slice(0, phone.start));
    const name = match?.[1];
    if (!name || NOT_A_CONTACT_NAME.test(name)) continue;
    const start = line.start + match[0].indexOf(name);
    found.push(candidate('name', start, start + name.length, 0.5, '同一行電話號碼前的 2–4 個中文字；收件資訊版面，低信心建議', 'loose'));
  }
  return found;
}

export function detectNames(text: string): Candidate[] {
  return [
    ...collect(text, LABEL_NAME_PATTERN, '姓名角色標籤後的 2–4 個中文字；規則建議結果'),
    ...collect(text, ROLE_NAME_PATTERN, '買家或賣家後以常見姓氏開頭、不是狀態詞的 2–4 個中文字；規則建議結果', (name) => startsLikeSurname(name) && !STATUS_PHRASE.test(name)),
    ...collect(text, FAMILY_LABEL_PATTERN, '戶籍資料行首的名、父、母、配偶標籤後的 2–4 個中文字；低信心建議'),
    ...detectIdBackNames(text),
    ...collect(text, STRONG_TITLE_PATTERN, '明確職稱標籤後的 2–4 個中文字；低信心建議'),
    ...collect(text, TITLE_BEFORE_PATTERN, '職稱或稱謂後的 2–4 個中文字；低信心建議'),
    ...collect(text, TITLE_AFTER_PATTERN, '2–4 個中文字後接職稱或稱謂；低信心建議'),
    ...detectNamesAbovePhones(text),
    ...detectNamesBesidePhones(text),
  ];
}
