// ============================================================
// vtube-client.js
// ============================================================

const VTS_PLUGIN_NAME      = 'SpriteAvatar';
const VTS_PLUGIN_DEVELOPER = 'TuNombre';

export class VTubeClient {
  constructor() {
    this.ws = null;
    this.port = 8001;
    this.token = null;
    this.authenticated = false;
    this.reqId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.reconnectTimer = null;
    this._started = false;
    this._loggingIn = false;
  }

  async init() {
    if (this._started) return;
    this._started = true;

    try {
      const saved = await window.vtsBridge?.loadToken();
      if (saved) {
        this.token = saved.authenticationToken || null;
        this.port  = saved.port || 8001;
        console.log('[VTS] Token guardado cargado. Puerto:', this.port);
      }
    } catch (_) {}

    window.vtsBridge?.onDiscovered((info) => this._onDiscovered(info));
    this.connect();
  }

  _onDiscovered(info) {
    if (!info || !info.port) return;
    if (info.port !== this.port) {
      this.port = info.port;
      this._closeWS();
    }
    if (!this.ws) this.connect();
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN ||
                    this.ws.readyState === WebSocket.CONNECTING)) return;
    try { this.ws = new WebSocket(`ws://127.0.0.1:${this.port}`); }
    catch (e) { this._scheduleReconnect(); return; }
    this.ws.onopen    = () => this._onOpen();
    this.ws.onmessage = (ev) => this._onMessage(ev);
    this.ws.onclose   = () => this._onClose();
    this.ws.onerror   = () => {};
  }

  _closeWS() {
    if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
    this.authenticated = false;
  }
  _onOpen() { this._authenticate(); }
  _onClose() { this.authenticated = false; this.ws = null; this._scheduleReconnect(); }

  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 3000);
  }

  send(messageType, data) {
    const id = 'req_' + (++this.reqId);
    const msg = {
      apiName: 'VTubeStudioPublicAPI',
      apiVersion: '1.0',
      requestID: id,
      messageType,
      data: data || {}
    };

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Timeout: ' + messageType));
      }, 10000);
      this.pending.set(id, { resolve, reject, timeout });
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(msg));
      } else {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(new Error('WS no conectado'));
      }
    });
  }

  _onMessage(ev) {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    const id = msg.requestID;
    if (id && this.pending.has(id)) {
      const p = this.pending.get(id);
      this.pending.delete(id);
      clearTimeout(p.timeout);
      if (msg.messageType === 'APIError') p.reject(new Error(msg.data?.message || 'APIError'));
      else p.resolve(msg);
    }
    this._emit(msg.messageType, msg);
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  _emit(type, msg) {
    const arr = this.listeners.get(type) || [];
    for (const fn of arr) { try { fn(msg); } catch (e) { console.error(e); } }
  }

  async _authenticate() {
    if (this._loggingIn) return;
    this._loggingIn = true;
    try {
      if (this.token) {
        try {
          const res = await this.send('AuthenticationRequest', {
            pluginName: VTS_PLUGIN_NAME,
            pluginDeveloper: VTS_PLUGIN_DEVELOPER,
            authenticationToken: this.token
          });
          if (res.data?.authenticated) {
            this.authenticated = true;
            console.log('[VTS] ✓ Autenticado con token guardado');
            this._emit('authenticated', res);
            this._loggingIn = false;
            return;
          }
        } catch (e) { this.token = null; }
      }

      try {
        const tokRes = await this.send('AuthenticationTokenRequest', {
          pluginName: VTS_PLUGIN_NAME,
          pluginDeveloper: VTS_PLUGIN_DEVELOPER
        });
        this.token = tokRes.data.authenticationToken;
        await window.vtsBridge?.saveToken({ authenticationToken: this.token, port: this.port });
        console.log('[VTS] ✓ Token obtenido y guardado');
      } catch (e) {
        console.warn('[VTS] Acceso denegado:', e.message);
        this._loggingIn = false;
        this._scheduleReconnect();
        return;
      }

      try {
        const authRes = await this.send('AuthenticationRequest', {
          pluginName: VTS_PLUGIN_NAME,
          pluginDeveloper: VTS_PLUGIN_DEVELOPER,
          authenticationToken: this.token
        });
        if (authRes.data?.authenticated) {
          this.authenticated = true;
          console.log('[VTS] ✓ Autenticado');
          this._emit('authenticated', authRes);
        }
      } catch (e) { console.warn('[VTS] Auth falló:', e.message); }
    } finally { this._loggingIn = false; }
  }

  async getHotkeys() { const r = await this.send('HotkeyListRequest', {}); return r.data?.availableHotkeys || []; }
  async triggerHotkey(hotkeyID) { return this.send('HotkeyTriggerRequest', { hotkeyID }); }
  async setExpression(expressionFile, active = true) { return this.send('ExpressionActivationRequest', { expressionFile, active }); }

  // ============================================================
  // PARÁMETROS
  // ============================================================

  async getLive2DParameterList() {
    const r = await this.send('Live2DParameterListRequest', {});
    return r.data || null;
  }

  async getParameterValue(name) {
    const r = await this.send('ParameterValueRequest', { name });
    return r.data || null;
  }

  async injectParameters(params, mode = 'set', faceFound = false) {
    return this.send('InjectParameterDataRequest', {
      faceFound,
      mode,
      parameterValues: params
    });
  }

  async listInputParameters() { const r = await this.send('InputParameterListRequest', {}); return r.data || null; }

  async moveModel(x, y, rotation = 0, timeInSeconds = 0.2) {
    return this.send('MoveModelRequest', {
      timeInSeconds, valuesAreRelativeToModel: false,
      positionX: x, positionY: y, rotation, size: 0
    });
  }
  async getCurrentModel() { const r = await this.send('CurrentModelRequest', {}); return r.data || null; }
  async getArtMeshList() { const r = await this.send('ArtMeshListRequest', {}); return r.data || null; }

  async subscribeModelOutline(draw = false) {
    return this.send('EventSubscriptionRequest', { eventName: 'ModelOutlineEvent', subscribe: true, config: { draw } });
  }
  async subscribeExpressionChanged() {
    return this.send('EventSubscriptionRequest', { eventName: 'Live2DCubismCoreExpressionChangedEvent', subscribe: true, config: {} });
  }
  async subscribeHotkeyTriggered() {
    return this.send('EventSubscriptionRequest', { eventName: 'HotkeyTriggeredEvent', subscribe: true, config: {} });
  }
}