import React from 'react';
import ReactDOM from 'react-dom/client';
import { message } from 'antd';
import 'antd/dist/reset.css';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { installGlobalErrorHandlers } from './utils/logger';
import reportWebVitals from './reportWebVitals';

// 全局异常上报（未捕获异常 / Promise 拒绝）
installGlobalErrorHandlers();

// エラー・警告・情報メッセージの表示時間を長めにする（既定 3 秒 → 6 秒）
message.config({
  duration: 5,
});

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement,
);
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
