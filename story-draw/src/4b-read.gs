// 從讀到的文字判斷帳號、標註與標籤。伺服器與即時掃描（site）共用這個檔案，所以不可使用 Google 的功能。

// 手機端的辨識會把「小時、分鐘、限時動態」讀成簡體，先統一。
const plain_ = (text) => String(text).normalize('NFKC').toLowerCase().replace(/小时/g, '小時').replace(/分钟/g, '分鐘').replace(/限时动态/g, '限時動態');
// IG 帳號沒有大寫，所以小寫字之間的大寫 I 其實是小寫 l。
const fixL_ = (text) => String(text).normalize('NFKC').replace(/[A-Za-z0-9._]{3,30}/g, (t) => (/[a-z]/.test(t) ? t.replace(/I/g, 'l') : t));
const AGE_ = /^(\d{1,2}(小時|分鐘|分|秒|天|週|[smhdw])|(小時|分鐘|分|秒|天|週))/;
const NOT_ACCOUNT_ = /^(\d+[smhdw]?|[45]g|lte|wi-?fi|am|pm|ig|fb|instagram|facebook|reels?|posts?|stories|story|your|followers?|following|message|sponsored|live)$/;

/** 標籤要完整相同：#googlepixel10 不算 #googlepixel。文字辨識可能在中文標籤中間加空白，所以忽略空白；英數字之間的空白視為標籤結束。 */
function hasTag_(text, tag) {
  const pattern = tag.split('').map((c) => c.replace(/[^\p{L}\p{N}_]/u, '\\$&')).join('[ \\t]*');
  return new RegExp(`#[ \\t]*${pattern}(?![\\p{L}\\p{N}_])`, 'u').test(text);
}

/**
 * 從辨識出的文字猜發布者帳號：取最上面幾行裡，第一個像帳號、又不是標註的字串。
 * 只用來預先填入欄位，一定要由工作人員和照片核對。
 */
function readScreen_(text, campaign) {
  const lines = plain_(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const heads = plain_(fixL_(text)).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8);
  const all = lines.join('\n');
  const ownStory = lines.slice(0, 6).some((l) => /你的限時動態|您的限時動態|your story/.test(l));
  // 帳號旁邊有發布時間的那一行最可靠；都沒有時，取最上面像帳號的。
  let best = null;
  if (!ownStory) for (const line of heads) {
    const words = line.replace(/([a-z0-9._])(小時|分鐘)/g, '$1 $2').split(/[\s·•|,:]+/);
    const at = words.findIndex((t) => /^[a-z0-9._]{3,30}$/.test(t) && /[a-z]/.test(t) && !NOT_ACCOUNT_.test(t) && t !== campaign.official_ig);
    if (at < 0) continue;
    const after = words.slice(at + 1).join('');
    const found = {
      account: words[at],
      timed: AGE_.test(after),
      // 應該是「1 小時」；只剩「小時」表示數字被黏進帳號，例如 name_99 讀成 name_991。
      glued: /\d$/.test(words[at]) && /^(小時|分鐘|分|秒|天)/.test(after),
    };
    if (!best || found.timed) best = found;
    if (found.timed) break;
  }
  const { account, timed, glued } = best || { account: null, timed: false, glued: false };
  const checks = [];
  if (campaign.official_ig) checks.push({ label: `@${campaign.official_ig}`, found: all.split(/[^a-z0-9._]+/).includes(campaign.official_ig) });
  if (campaign.hashtag) checks.push({ label: `#${campaign.hashtag}`, found: hasTag_(all, plain_(campaign.hashtag)) });
  const met = !checks.length || (campaign.share_rule === 'all' ? checks.every((c) => c.found) : checks.some((c) => c.found));
  return { account, timed, glued, ownStory, checks, met };
}
