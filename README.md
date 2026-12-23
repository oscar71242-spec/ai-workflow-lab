# ai-workflow-lab
AI 協作流程測試，只含假資料

## 選片計算

`src/calculateSelection.js` 依方案張數、已選張數與加購單價，計算剩餘張數與加購費用：

```js
const { calculateSelection } = require('./src/calculateSelection');

calculateSelection({ included: 20, selected: 23, extraPrice: 100 });
// { remaining: 0, extraCount: 3, extraTotal: 300 }
```

任何輸入不是 0 以上的整數時，會拋出錯誤。

## 共用協作紀錄

多個 AI 交接任務用的虛構紀錄與規則，見 [docs/collaboration](docs/collaboration/README.md)。

## 執行測試

需要 Node.js 22 以上，不需安裝任何套件：

```sh
npm test
```

開啟或更新 PR 時，GitHub Actions 也會自動執行同一組測試。
