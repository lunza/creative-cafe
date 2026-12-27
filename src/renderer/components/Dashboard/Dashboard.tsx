import React, { useEffect, useState, useRef, useMemo } from 'react';
import { Card, Row, Col, Statistic, Button, Space, message, Typography, Tag } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import {
  BookOutlined,
  UserOutlined,
  ReloadOutlined,
  LoadingOutlined,
  LeftOutlined,
  RightOutlined,
  BulbOutlined,
  IdcardOutlined as AvatarIcon,
  DatabaseOutlined,
  CloudServerOutlined as EngineIcon,
  DeploymentUnitOutlined as VectorIcon,
  FolderOpenOutlined
} from '@ant-design/icons';
import { Carousel } from 'antd';
import { useDataStore } from '../../stores/dataStore';
import { useWorldBookStore } from '../../stores/worldBookStore';
import { useSettingStore } from '../../stores/settingStore';
// Spec: settings-feature-optimization-report / N6, M-17（统一封装）
import { useUIStore } from '../../stores/uiStore';
import { useLogStore } from '../../stores/logStore';
import { useVectorStore } from '../../stores/vectorStore';
import { ANIMATIONS, ANIMATION_DELAYS, CARD_ANIMATIONS, HOVER_EFFECTS, BUTTON_ANIMATIONS } from '../../utils/animation';

import './Dashboard.css';

const Dashboard: React.FC = () => {
  const characters = useDataStore(s => s.characters);
  const avatars = useDataStore(s => s.avatars);
  const fetchCharacters = useDataStore(s => s.fetchCharacters);
  const fetchAvatars = useDataStore(s => s.fetchAvatars);
  const dataError = useDataStore(s => s.error);
  const worldBooks = useWorldBookStore(s => s.worldBooks);
  const fetchWorldBooks = useWorldBookStore(s => s.fetchWorldBooks);
  const worldBookError = useWorldBookStore(s => s.error);
  const setting = useSettingStore(s => s.setting);
  // 【页面进入性能】设置由 App 启动时全局加载，此处只读取加载状态，不再重复 fetchSetting
  const settingLoading = useSettingStore(s => s.loading);
  const testConnection = useSettingStore(s => s.testConnection);
  const animationEnabled = useUIStore(s => s.animationEnabled);
  const addLog = useLogStore(s => s.addLog);
  const testVectorConnection = useVectorStore(s => s.testConnection);
  const testVectorStorage = useVectorStore(s => s.testStorage);
  const lastTestResult = useVectorStore(s => s.lastTestResult);
  const clearTestResult = useVectorStore(s => s.clearTestResult);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const backgroundRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(800);

  // AI engine status
  const [aiEngineStatus, setAiEngineStatus] = useState<{ connected: boolean; engineName: string; model: string; responseTime?: number } | null>(null);
  const [aiEngineLoading, setAiEngineLoading] = useState(true);

  // Storage usage
  const [storageSize, setStorageSize] = useState<string>('加载中...');
  const [storageLoading, setStorageLoading] = useState(true);

  // Vector engine status
  const [vectorEngineStatus, setVectorEngineStatus] = useState<{ connected: boolean; mode: string; dimension?: number; responseTime?: number } | null>(null);
  const [vectorEngineLoading, setVectorEngineLoading] = useState(true);

  // Vector storage status
  const [vectorStorageStatus, setVectorStorageStatus] = useState<{ success: boolean; mode: string; vectorCount: number } | null>(null);
  const [vectorStorageLoading, setVectorStorageLoading] = useState(true);

  const getAnimatedClass = (className: string, animationName: string): string => {
    return animationEnabled ? `${className} ${animationName}` : className;
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.target as HTMLImageElement;
    setImageSize({ width: img.naturalWidth, height: img.naturalHeight });
  };

  const getBackgroundSize = () => {
    if (!setting?.dashboardBackgroundImage) {
      return { height: 200 };
    }
    const minHeight = 100;
    const maxHeight = 800;
    const { width, height } = imageSize;
    if (width === 0 || height === 0) {
      return { height: minHeight };
    }
    const aspectRatio = width / height;
    const calculatedHeight = containerWidth / aspectRatio;
    let finalHeight = calculatedHeight;
    if (finalHeight < minHeight) finalHeight = minHeight;
    if (finalHeight > maxHeight) finalHeight = maxHeight;
    return { height: finalHeight, objectFit: 'cover' as const };
  };

  useEffect(() => {
    const updateContainerWidth = () => {
      if (backgroundRef.current) {
        setContainerWidth(backgroundRef.current.offsetWidth);
      }
    };
    updateContainerWidth();
    window.addEventListener('resize', updateContainerWidth);
    return () => window.removeEventListener('resize', updateContainerWidth);
  }, []);

  const backgroundStyle = React.useMemo(() => {
    return getBackgroundSize();
  }, [containerWidth, imageSize, setting?.dashboardBackgroundImage]);

  useEffect(() => {
    fetchWorldBooks();
    fetchCharacters();
    fetchAvatars();
  }, [fetchWorldBooks, fetchCharacters, fetchAvatars]);

  // Fetch storage size on mount
  useEffect(() => {
    const fetchStorageSize = async () => {
      try {
        const result = await window.electronAPI.app.getUserDataSize();
        if (result.success) {
          setStorageSize(result.formattedSize || '0 B');
        } else {
          setStorageSize('获取失败');
        }
      } catch {
        setStorageSize('获取失败');
      } finally {
        setStorageLoading(false);
      }
    };
    fetchStorageSize();
  }, []);

  // Test AI engine connection on mount
  useEffect(() => {
    const testAiEngine = async () => {
      try {
        // 【页面进入性能】不再自行 setting:load，直接复用 settingStore 的全局加载结果
        const testSetting = setting;
        // 设置仍在加载时保持 loading 状态，避免闪现「未配置」
        if (!testSetting && settingLoading) return;
        if (!testSetting || !testSetting.aiEngines || testSetting.aiEngines.length === 0) {
          setAiEngineStatus({ connected: false, engineName: '未配置', model: '-' });
          setAiEngineLoading(false);
          return;
        }

        const activeEngine = testSetting.activeEngineId
          ? testSetting.aiEngines.find(e => e.id === testSetting.activeEngineId)
          : testSetting.aiEngines[0];

        if (!activeEngine || !activeEngine.api_url) {
          setAiEngineStatus({ connected: false, engineName: '未配置', model: '-' });
          setAiEngineLoading(false);
          return;
        }

        const result = await testConnection(testSetting);
        if (result.success) {
          setAiEngineStatus({
            connected: true,
            engineName: activeEngine.name || '未知引擎',
            model: activeEngine.model_name || '-',
            responseTime: result.responseTime
          });
        } else {
          setAiEngineStatus({
            connected: false,
            engineName: activeEngine.name || '未知引擎',
            model: activeEngine.model_name || '-'
          });
        }
      } catch {
        setAiEngineStatus(null);
      } finally {
        setAiEngineLoading(false);
      }
    };
    testAiEngine();
  }, [setting, settingLoading, testConnection]);

  // Test vector engine connection on mount
  useEffect(() => {
    const testVectorEngine = async () => {
      try {
        const result = await testVectorConnection();
        if (result.success) {
          // Parse response time from details string like "成功: 维度=4096, 向量数量=1, 耗时=50ms"
          let responseTime: number | undefined;
          if (result.details && result.details.includes('耗时=')) {
            const match = result.details.match(/耗时=(\d+)ms/);
            if (match) {
              responseTime = parseInt(match[1]);
            }
          }
          setVectorEngineStatus({
            connected: true,
            mode: result.mode,
            dimension: result.dimension,
            responseTime
          });
        } else {
          setVectorEngineStatus({
            connected: false,
            mode: result.mode || '未知'
          });
        }
      } catch {
        setVectorEngineStatus({ connected: false, mode: '未知' });
      } finally {
        setVectorEngineLoading(false);
      }
    };
    testVectorEngine();
  }, [testVectorConnection]);

  // Test vector storage on mount
  useEffect(() => {
    const testVectorStorageFn = async () => {
      try {
        const result = await testVectorStorage();
        if (result.success) {
          setVectorStorageStatus({
            success: true,
            mode: result.mode,
            vectorCount: result.vectorCount || 0
          });
        } else {
          setVectorStorageStatus({
            success: false,
            mode: result.mode || '未知',
            vectorCount: 0
          });
        }
      } catch {
        setVectorStorageStatus({ success: false, mode: '未知', vectorCount: 0 });
      } finally {
        setVectorStorageLoading(false);
      }
    };
    testVectorStorageFn();
  }, [testVectorStorage]);

  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    addLog('正在检查更新...', 'info');
    try {
      const result = await window.electronAPI.update.check();
      if (result.success && result.data) {
        const { hasUpdate, currentVersion, latestVersion, commits } = result.data;
        if (hasUpdate) {
          addLog(`发现新版本: ${latestVersion} (当前版本: ${currentVersion})`, 'warn');
          Modal.confirm({
            title: '发现新版本',
            content: (
              <div>
                <p>当前版本: {currentVersion}</p>
                <p>最新版本: {latestVersion}</p>
                {commits && commits.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <p style={{ fontWeight: 'bold' }}>更新内容：</p>
                    <ul style={{ maxHeight: 200, overflowY: 'auto', margin: 0, paddingLeft: 20 }}>
                      {commits.map((commit, index) => (
                        <li key={index} style={{ marginBottom: 4 }}>
                          <span style={{ color: '#999', fontSize: 12 }}>{commit.hash}</span> {commit.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p style={{ marginTop: 12 }}>是否拉取最新代码并重新编译？</p>
              </div>
            ),
            onOk: async () => {
              addLog('开始拉取更新...', 'info');
              try {
                const pullResult = await window.electronAPI.update.pull();
                if (pullResult.success) {
                  if (pullResult.data?.compiled) {
                    addLog('更新完成，项目已重新编译', 'info');
                    message.success('更新成功，项目已重新编译');
                  } else {
                    addLog('代码已更新，但编译失败', 'warn');
                    message.warning('代码已更新，但编译失败，请查看日志');
                  }
                  if (pullResult.logs && pullResult.logs.length > 0) {
                    pullResult.logs.forEach(log => addLog(log, pullResult.data?.compiled ? 'info' : 'warn'));
                  }
                } else {
                  addLog(pullResult.message || '更新失败', 'error');
                  message.error(pullResult.message || '更新失败');
                }
              } catch (error) {
                addLog('更新错误', 'error', { category: 'update', error: error instanceof Error ? error : undefined, details: '拉取更新时发生错误' });
                message.error('更新失败');
              }
            },
            onCancel: () => { addLog('取消更新', 'info'); }
          });
        } else {
          addLog(`已是最新版本: ${currentVersion}`, 'info');
          message.success(`已是最新版本: ${currentVersion}`);
        }
      } else {
        addLog('检查更新失败', 'error', { category: 'update', details: '检查更新时失败' });
        message.error(`检查更新失败: ${result.message}`);
      }
    } catch (error) {
      addLog('检查更新错误', 'error', { category: 'update', error: error instanceof Error ? error : undefined, details: '检查更新时发生异常' });
      message.error('检查更新失败');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleOpenWorldBookFolder = async () => {
    try {
      addLog('打开世界书存储文件夹', 'info');
      const folderPath = '__USER_DATA__/data/worldbooks';
      const userDataPath = await window.electronAPI.app.getUserDataPath();
      const resolvedPath = folderPath.replace('__USER_DATA__', userDataPath);
      const result = await window.electronAPI.file.openFolder(resolvedPath);
      if (!result.success) throw new Error(result.message || '打开文件夹失败');
    } catch (error) {
      addLog('打开世界书存储文件夹失败', 'error', { category: 'file', error: error instanceof Error ? error : undefined, details: '打开世界书存储文件夹时发生错误' });
      message.error('打开文件夹失败');
    }
  };

  const handleOpenCharacterFolder = async () => {
    try {
      addLog('打开角色卡存储文件夹', 'info');
      const folderPath = '__USER_DATA__/data/characters';
      const userDataPath = await window.electronAPI.app.getUserDataPath();
      const resolvedPath = folderPath.replace('__USER_DATA__', userDataPath);
      const result = await window.electronAPI.file.openFolder(resolvedPath);
      if (!result.success) throw new Error(result.message || '打开文件夹失败');
    } catch (error) {
      addLog('打开角色卡存储文件夹失败', 'error', { category: 'file', error: error instanceof Error ? error : undefined, details: '打开角色卡存储文件夹时发生错误' });
      message.error('打开文件夹失败');
    }
  };

  const handleOpenAvatarFolder = async () => {
    try {
      addLog('打开用户设定存储文件夹', 'info');
      const folderPath = '__USER_DATA__/data/avatars';
      const userDataPath = await window.electronAPI.app.getUserDataPath();
      const resolvedPath = folderPath.replace('__USER_DATA__', userDataPath);
      const result = await window.electronAPI.file.openFolder(resolvedPath);
      if (!result.success) throw new Error(result.message || '打开文件夹失败');
    } catch (error) {
      addLog('打开用户设定存储文件夹失败', 'error', { category: 'file', error: error instanceof Error ? error : undefined, details: '打开用户设定存储文件夹时发生错误' });
      message.error('打开文件夹失败');
    }
  };

  const handleOpenUserDataFolder = async () => {
    try {
      addLog('打开数据存储文件夹', 'info');
      const userDataPath = await window.electronAPI.app.getUserDataPath();
      const result = await window.electronAPI.file.openFolder(userDataPath);
      if (!result.success) throw new Error(result.message || '打开文件夹失败');
    } catch (error) {
      addLog('打开数据存储文件夹失败', 'error', { category: 'file', error: error instanceof Error ? error : undefined, details: '打开数据存储文件夹时发生错误' });
      message.error('打开文件夹失败');
    }
  };

  const handleOpenVectorStorageFolder = async () => {
    try {
      addLog('打开向量存储文件夹', 'info');
      const vectorPath = await window.electronAPI.vector.getStorePath();
      const result = await window.electronAPI.file.openFolder(vectorPath);
      if (!result.success) throw new Error(result.message || '打开文件夹失败');
    } catch (error) {
      addLog('打开向量存储文件夹失败', 'error', { category: 'file', error: error instanceof Error ? error : undefined, details: '打开向量存储文件夹时发生错误' });
      message.error('打开文件夹失败');
    }
  };

  interface Tip {
    id: number;
    title: string;
    content: string;
  }

  const [tips, setTips] = useState<Tip[]>([]);
  const [tipsLoading, setTipsLoading] = useState(true);
  const carouselRef = useRef<any>(null);
  const tipsCacheRef = useRef<Tip[] | null>(null);

  useEffect(() => {
    const loadTips = async () => {
      if (tipsCacheRef.current) {
        setTips(tipsCacheRef.current);
        setTipsLoading(false);
        return;
      }
      
      try {
        const tipsData = await window.electronAPI.file.readJson('tips');
        if (tipsData && Array.isArray(tipsData)) {
          tipsCacheRef.current = tipsData;
          setTips(tipsData);
        }
      } catch (error) {
        console.error('Failed to load tips:', error);
        // [2026-12-21] tips.json 缺失/读取失败时的内置兜底：与 docs/user-manual.md（v2.8.4）保持一致
        const defaultTips: Tip[] = [
          {
            id: 1,
            title: '🚀 首次使用：先配好 AI 引擎',
            content:
              '进入「设置 → AI 引擎」→「管理引擎」→「添加新引擎」，填写 API 地址、API 密钥与模型名称，点击「测试连通性」。测试成功会自动回填模型能力与上下文元数据，最后点页面底部「保存设置」。所有 AI 功能都依赖这一步。',
          },
          {
            id: 2,
            title: '🧭 侧边栏功能一览',
            content:
              '左侧依次为：仪表盘、创作中心（聊天模式 / 写作模式 2.0 / 群聊模式）、世界书、用户人设、角色卡、记忆中心、风格中心、质检中心、知识库、智能体中心（智能体模式激活时显示）、提示词管理，以及底部固定的设置。开启调试模式后还会出现带 DEV 徽标的「测试 · 向量化诊断」。',
          },
          {
            id: 3,
            title: '💬 对话模式：三个效率入口',
            content:
              '按 Ctrl+K 打开命令面板（清空 / 全屏 / 导出 / 重新生成 / 继续生成 / AI 回复）；输入框输入 / 可查看斜杠命令（/clear 清空 · /retry 重生成 · /continue 续写 · /ai-reply 代写 · /roll 掷点 · /help 帮助）；顶栏问号按钮可查看快捷键提示（Esc 取消生成）。',
          },
          {
            id: 4,
            title: '🕒 角色自驱：让角色自己推进剧情',
            content:
              '对话输入栏时钟图标可打开「角色自驱」，设定推进时长（上限 72 小时）让角色按时间轴自主叙述。支持分段流式与停止；对自驱消息点重新生成会原地重跑同一条消息，不会卷回前面的内容，PC 与移动端行为一致。',
          },
          {
            id: 5,
            title: '🧠 叙事记忆：预算触顶会自动整理',
            content:
              '叙事记忆采用「事件时间线 + 事实档案 + 分层摘要」三层结构，默认每 10 轮压缩一次摘要并保留最近 10 轮原文。注入预算为 min(10000, 上下文×4%)，达到 85% 或触发截断时会自动压缩最近 10 轮之外的旧事件；预览顶部带当前剧情时间锚点。',
          },
          {
            id: 6,
            title: '📊 角色状态：量表范围不是 0~100',
            content:
              '每个状态都有独立量表范围（如 0~200）与 20 个阶段，只有达到自身 max 值才算封顶；提示词会注入范围、阶段占比与 80% 阈值。另有「阶段瓶颈」：跨 1 个阶段需单轮变化达到门槛（默认阶段宽度一半），升与降同一规则，日常小增减不会顶满好感度。可在角色卡「状态配置」为每个状态单独设置瓶颈与自然回落步长（回落 0 关闭、留空自动识别）。',
          },
          {
            id: 7,
            title: '✍️ 写作模式 2.0：分片流水线',
            content:
              '「内容创作」右侧的生成流水线可把一章拆成 1~10 个分片分别生成、逐片确认，再合并为章节正文；配合剧情检查、跨章审查与表格整理（独立写作模板，非旧记忆表格）。审阅导出支持 TXT / Markdown / JSON。',
          },
          {
            id: 8,
            title: '🎲 群聊与跑团：全员申报 → 法官裁决 → 发布',
            content:
              '创作中心「群聊模式」可在自由群聊 / 剧本 / 跑团三模式间切换。跑团模式每轮由活跃角色申报、法官裁决后发布；角色卡自带状态与 20 阶段默认保留，AI 只能追加扩展状态且需审核。信息隔离为硬约束，并可在「隔离检查器」核查。',
          },
          {
            id: 9,
            title: '🎨 对话图片生成与参考图规则',
            content:
              '只有自然语言图像模型（Qwen-Image-2.1、MiniMax-H3-Image）支持参考图；参考图仅从角色定妆类素材（角色卡图片、立绘、三视图）中取，最多 3 张，避免生成结果出现多个角色。SDXL 与 Anima 不使用参考图。',
          },
          {
            id: 10,
            title: '📱 安卓客户端：连电脑端用法',
            content:
              '手机端是纯客户端，所有数据真源在电脑端。保持电脑端应用运行并连接同一局域网，打开 APK 会自动扫描 8787 端口发现服务；也可在「高级：手动输入地址」填 电脑IP:8787。注意 LAN API 无鉴权且为明文 HTTP，不要暴露公网。',
          },
          {
            id: 11,
            title: '🔁 误操作可回滚',
            content:
              '设置页底部「历史版本」保留最近 20 次保存；提示词管理支持版本对比与回溯；写作章节与对话消息各有版本历史；角色卡状态可按消息卷回。重置设置不会删除知识库与文件路径数据。',
          },
          {
            id: 12,
            title: '🛟 遇到问题先看这里',
            content:
              '点击顶栏「帮助」打开系统内使用手册（支持目录与全文搜索）。常见问题：AI 不回复→先测连通性；能力图标全灰→点测试连通性；侧边栏没有智能体中心→在 AI 引擎里强制开启智能体模式；手机连不上→确认 PC 在运行且防火墙放行 8787。',
          },
        ];
        tipsCacheRef.current = defaultTips;
        setTips(defaultTips);
      } finally {
        setTipsLoading(false);
      }
    };
    loadTips();
  }, []);

  const totalWorldBooks = worldBooks.length;
  const totalCharacters = characters.length;
  const totalAvatars = avatars.length;

  return (
    <div className={getAnimatedClass('dashboard', ANIMATIONS.fadeIn)}>
      <div style={{ width: '100%', maxWidth: '100%', overflow: 'hidden', padding: '0 16px', boxSizing: 'border-box' }}>
        <h2>仪表盘</h2>

        <div
          ref={backgroundRef}
          className={getAnimatedClass('dashboard-background', ANIMATIONS.fadeInDown)}
          style={{ height: backgroundStyle.height }}
        >
          {setting?.dashboardBackgroundImage ? (
            <img
              src={setting.dashboardBackgroundImage}
              alt="仪表盘背景"
              onLoad={handleImageLoad}
              onError={() => {
                addLog('仪表盘背景图片加载失败', 'warn');
                setImageSize({ width: 0, height: 0 });
              }}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: '16px' }}
            />
          ) : (
            <div className="background-placeholder">
              <p>背景图片区域</p>
              <p style={{ fontSize: 12, marginTop: 8, color: '#888' }}>在设置页面上传自定义背景图片</p>
            </div>
          )}
        </div>

        <Row gutter={[16, 16]} style={{ marginTop: 24, width: '100%', marginLeft: 0, marginRight: 0 }}>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card onClick={handleOpenWorldBookFolder} style={{ cursor: 'pointer' }} hoverable className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['100']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              <Statistic 
                title="世界书数量" 
                value={worldBookError ? '加载失败' : totalWorldBooks} 
                prefix={<BookOutlined />} 
                valueStyle={{ color: worldBookError ? '#cf1322' : '#3f8600' }} 
              />
            </Card>
          </Col>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card onClick={handleOpenCharacterFolder} style={{ cursor: 'pointer' }} hoverable className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['200']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              <Statistic 
                title="角色卡数量" 
                value={dataError ? '加载失败' : totalCharacters} 
                prefix={<UserOutlined />} 
                valueStyle={{ color: dataError ? '#cf1322' : '#1890ff' }} 
              />
            </Card>
          </Col>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card onClick={handleOpenAvatarFolder} style={{ cursor: 'pointer' }} hoverable className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['300']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              <Statistic 
                title="用户设定数量" 
                value={dataError ? '加载失败' : totalAvatars} 
                prefix={<AvatarIcon />} 
                valueStyle={{ color: dataError ? '#cf1322' : '#fa8c16' }} 
              />
            </Card>
          </Col>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card onClick={handleOpenUserDataFolder} style={{ cursor: 'pointer' }} hoverable className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['400']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              <Statistic
                title="已占用存储空间"
                value={storageLoading ? <LoadingOutlined spin /> : storageSize}
                prefix={<DatabaseOutlined />}
                valueStyle={{ color: '#1890ff' }}
              />
            </Card>
          </Col>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['500']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              {aiEngineLoading ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <Statistic
                    title="AI引擎状态"
                    value={<LoadingOutlined spin />}
                    prefix={<EngineIcon />}
                    valueStyle={{ color: '#1890ff' }}
                  />
                </div>
              ) : aiEngineStatus ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <div style={{ marginBottom: 8 }}>
                    <Tag color={aiEngineStatus.connected ? 'success' : 'error'}>
                      {aiEngineStatus.connected ? '已连接' : '未连接'}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {aiEngineStatus.engineName}
                    {aiEngineStatus.model && ` · ${aiEngineStatus.model}`}
                    {aiEngineStatus.responseTime && ` · ${aiEngineStatus.responseTime}ms`}
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <Statistic
                    title="AI引擎状态"
                    value="未知"
                    prefix={<EngineIcon />}
                    valueStyle={{ color: '#cf1322' }}
                  />
                </div>
              )}
            </Card>
          </Col>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['600']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              {vectorEngineLoading ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <Statistic
                    title="向量模型状态"
                    value={<LoadingOutlined spin />}
                    prefix={<VectorIcon />}
                    valueStyle={{ color: '#1890ff' }}
                  />
                </div>
              ) : vectorEngineStatus ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <div style={{ marginBottom: 8 }}>
                    <Tag color={vectorEngineStatus.connected ? 'success' : 'error'}>
                      {vectorEngineStatus.connected ? '已连接' : '未连接'}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {vectorEngineStatus.mode === 'remote' ? '远程模型' : '本地模型'}
                    {vectorEngineStatus.dimension && ` · ${vectorEngineStatus.dimension}维`}
                    {vectorEngineStatus.responseTime && ` · ${vectorEngineStatus.responseTime}ms`}
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <Statistic
                    title="向量模型状态"
                    value="未知"
                    prefix={<VectorIcon />}
                    valueStyle={{ color: '#cf1322' }}
                  />
                </div>
              )}
            </Card>
          </Col>
          <Col xs={24} sm={12} md={4} style={{ paddingLeft: 8, paddingRight: 8 }}>
            <Card onClick={handleOpenVectorStorageFolder} style={{ cursor: 'pointer' }} hoverable className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['700']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}>
              {vectorStorageLoading ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <Statistic
                    title="向量存储情况"
                    value={<LoadingOutlined spin />}
                    prefix={<FolderOpenOutlined />}
                    valueStyle={{ color: '#1890ff' }}
                  />
                </div>
              ) : vectorStorageStatus ? (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <div style={{ marginBottom: 8 }}>
                    <Tag color={vectorStorageStatus.success ? 'success' : 'error'}>
                      {vectorStorageStatus.mode === 'sqlite-vec' ? 'sqlite-vec' : vectorStorageStatus.mode}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    总向量数量: {vectorStorageStatus.vectorCount}
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <Statistic
                    title="向量存储情况"
                    value="未知"
                    prefix={<FolderOpenOutlined />}
                    valueStyle={{ color: '#cf1322' }}
                  />
                </div>
              )}
            </Card>
          </Col>
        </Row>

        <div style={{ marginTop: 16, marginBottom: 80, width: '100%', boxSizing: 'border-box' }}>
          <Card
            title={<Space><BulbOutlined /> 使用技巧</Space>}
            className={getAnimatedClass('', `${ANIMATIONS.fadeInUp} ${ANIMATION_DELAYS['600']} ${CARD_ANIMATIONS.animated} ${HOVER_EFFECTS.lift}`)}
            extra={
              <Space>
                <Button shape="circle" icon={<LeftOutlined />} onClick={() => carouselRef.current?.prev()} />
                <Button shape="circle" icon={<RightOutlined />} onClick={() => carouselRef.current?.next()} />
              </Space>
            }
          >
            {tipsLoading ? (
              <div style={{ textAlign: 'center', padding: '40px' }}>
                <LoadingOutlined style={{ fontSize: 24 }} spin />
                <div style={{ marginTop: 8 }}>加载中...</div>
              </div>
            ) : tips.length > 0 ? (
              <Carousel ref={carouselRef} dots autoplay autoplaySpeed={5000} easing="ease-in-out">
                {tips.map((tip) => (
                  <div key={tip.id} style={{ padding: '8px 0' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 100, justifyContent: 'center' }}>
                      <Typography.Title level={4} style={{ marginBottom: 12, color: '#722ed1', marginTop: 0 }}>{tip.title}</Typography.Title>
                      <Typography.Paragraph style={{ fontSize: '16px', lineHeight: 1.8, marginBottom: 0 }}>{tip.content}</Typography.Paragraph>
                    </div>
                  </div>
                ))}
              </Carousel>
            ) : (
              <div style={{ textAlign: 'center', padding: '40px' }}><p>暂无使用技巧</p></div>
            )}
          </Card>
        </div>
      </div>

      <div className={getAnimatedClass('dashboard-buttons', ANIMATIONS.fadeInUp)}>
        <Space>
          <Button
            size="large"
            icon={isCheckingUpdate ? <LoadingOutlined spin /> : <ReloadOutlined />}
            onClick={handleCheckUpdate}
            loading={isCheckingUpdate}
            className={getAnimatedClass('update-button', BUTTON_ANIMATIONS.animated)}
          >
            检查更新
          </Button>
        </Space>
      </div>
    </div>
  );
};

export default Dashboard;
