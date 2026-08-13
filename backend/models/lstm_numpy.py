"""
Real LSTM implementation in pure NumPy.

This replaces the previous "LSTM" that was actually a single linear
regression fit via least-squares over flattened windows. This module
implements an actual LSTM cell (input/forget/output gates + cell state)
with full backpropagation-through-time (BPTT) and Adam optimization,
so gradients genuinely flow through the recurrent structure.

Kept dependency-free (no PyTorch/TensorFlow) on purpose, consistent with
the project's original goal of a lightweight production deployment.
"""

import numpy as np
import logging

logger = logging.getLogger(__name__)


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -60, 60)))


class NumpyLSTM:
    """Single-layer LSTM -> Dense(1) regressor, trained with BPTT + Adam.

    Interface:
        model = NumpyLSTM(input_size=1, hidden_size=32)
        model.fit(X, y)          # X: (N, T, input_size), y: (N,)
        model.predict(X)         # -> (N,)
        h = model.forward_hidden(x_seq)  # last hidden state for a single (T, input_size) sequence
    """

    def __init__(
        self,
        input_size: int = 1,
        hidden_size: int = 24,
        epochs: int = 60,
        lr: float = 0.03,
        batch_size: int = 32,
        l2: float = 1e-5,
        grad_clip: float = 5.0,
        patience: int = 8,
        seed: int = 42,
    ):
        self.input_size = input_size
        self.hidden_size = hidden_size
        self.epochs = epochs
        self.lr = lr
        self.batch_size = batch_size
        self.l2 = l2
        self.grad_clip = grad_clip
        self.patience = patience
        self.rng = np.random.default_rng(seed)
        self._init_weights()
        self.train_loss_history = []
        self.val_loss_history = []

    # ------------------------------------------------------------------ #
    # Weight init / Adam state
    # ------------------------------------------------------------------ #
    def _init_weights(self):
        H, D = self.hidden_size, self.input_size
        z_dim = H + D
        scale = 1.0 / np.sqrt(z_dim)

        # Combined gate weights: order = [i, f, o, g] (input, forget, output, candidate)
        self.Wz = self.rng.uniform(-scale, scale, size=(4 * H, z_dim)).astype(np.float64)
        self.bz = np.zeros(4 * H, dtype=np.float64)
        # Forget gate bias initialized to 1.0 (standard trick, helps early training)
        self.bz[H:2 * H] = 1.0

        # Output dense layer: hidden_state -> scalar prediction
        self.Wy = self.rng.uniform(-scale, scale, size=(1, H)).astype(np.float64)
        self.by = np.zeros(1, dtype=np.float64)

        # Adam moment buffers
        self._m = {}
        self._v = {}
        for name in ["Wz", "bz", "Wy", "by"]:
            self._m[name] = np.zeros_like(getattr(self, name))
            self._v[name] = np.zeros_like(getattr(self, name))
        self._t = 0

    # ------------------------------------------------------------------ #
    # Forward pass for one sample sequence (T, D) -> caches all gate values
    # ------------------------------------------------------------------ #
    def _forward_sample(self, x_seq: np.ndarray):
        T = x_seq.shape[0]
        H = self.hidden_size
        h_prev = np.zeros(H)
        c_prev = np.zeros(H)

        cache = {
            "z": [], "i": [], "f": [], "o": [], "g": [], "c": [c_prev], "h": [h_prev]
        }

        for t in range(T):
            x_t = x_seq[t]
            z = np.concatenate([h_prev, x_t])
            gates = self.Wz @ z + self.bz
            i_t = _sigmoid(gates[0:H])
            f_t = _sigmoid(gates[H:2 * H])
            o_t = _sigmoid(gates[2 * H:3 * H])
            g_t = np.tanh(gates[3 * H:4 * H])

            c_t = f_t * c_prev + i_t * g_t
            h_t = o_t * np.tanh(c_t)

            cache["z"].append(z)
            cache["i"].append(i_t)
            cache["f"].append(f_t)
            cache["o"].append(o_t)
            cache["g"].append(g_t)
            cache["c"].append(c_t)
            cache["h"].append(h_t)

            h_prev, c_prev = h_t, c_t

        y_pred = float((self.Wy @ h_prev + self.by)[0])
        return y_pred, cache

    # ------------------------------------------------------------------ #
    # Backward pass (BPTT) for one sample -> gradients dict
    # ------------------------------------------------------------------ #
    def _backward_sample(self, cache: dict, dy: float):
        H = self.hidden_size
        T = len(cache["i"])

        dWz = np.zeros_like(self.Wz)
        dbz = np.zeros_like(self.bz)
        dWy = dy * cache["h"][T]  # dL/dWy = dy * h_T
        dWy = dWy.reshape(1, H)
        dby = np.array([dy])

        dh_next = (self.Wy.flatten() * dy)  # gradient flowing into h_T from output layer
        dc_next = np.zeros(H)

        for t in reversed(range(T)):
            h_t, c_t, c_prev = cache["h"][t + 1], cache["c"][t + 1], cache["c"][t]
            i_t, f_t, o_t, g_t = cache["i"][t], cache["f"][t], cache["o"][t], cache["g"][t]
            z_t = cache["z"][t]

            dh = dh_next
            tanh_c = np.tanh(c_t)
            do = dh * tanh_c
            dc = dc_next + dh * o_t * (1 - tanh_c ** 2)

            df = dc * c_prev
            di = dc * g_t
            dg = dc * i_t
            dc_prev = dc * f_t

            dsi = di * i_t * (1 - i_t)
            dsf = df * f_t * (1 - f_t)
            dso = do * o_t * (1 - o_t)
            dsg = dg * (1 - g_t ** 2)

            dgates = np.concatenate([dsi, dsf, dso, dsg])  # (4H,)

            dWz += np.outer(dgates, z_t)
            dbz += dgates

            dz = self.Wz.T @ dgates
            dh_prev = dz[:H]

            dh_next = dh_prev
            dc_next = dc_prev

        return {"Wz": dWz, "bz": dbz, "Wy": dWy, "by": dby}

    # ------------------------------------------------------------------ #
    # Adam update
    # ------------------------------------------------------------------ #
    def _adam_step(self, grads: dict, beta1=0.9, beta2=0.999, eps=1e-8):
        self._t += 1
        for name, g in grads.items():
            param = getattr(self, name)
            g = g + self.l2 * param  # L2 regularization
            # gradient clipping (global norm per-parameter, simple & effective here)
            norm = np.linalg.norm(g)
            if norm > self.grad_clip:
                g = g * (self.grad_clip / (norm + 1e-8))

            self._m[name] = beta1 * self._m[name] + (1 - beta1) * g
            self._v[name] = beta2 * self._v[name] + (1 - beta2) * (g ** 2)
            m_hat = self._m[name] / (1 - beta1 ** self._t)
            v_hat = self._v[name] / (1 - beta2 ** self._t)
            setattr(self, name, param - self.lr * m_hat / (np.sqrt(v_hat) + eps))

    # ------------------------------------------------------------------ #
    # Public API
    # ------------------------------------------------------------------ #
    def fit(self, X: np.ndarray, y: np.ndarray, X_val: np.ndarray = None, y_val: np.ndarray = None):
        """X: (N, T, input_size), y: (N,)"""
        n = len(X)
        if n == 0:
            raise ValueError("Cannot fit LSTM on empty dataset")

        idx = np.arange(n)
        best_val = np.inf
        best_weights = None
        epochs_no_improve = 0

        for epoch in range(self.epochs):
            self.rng.shuffle(idx)
            epoch_loss = 0.0
            n_batches = 0

            for start in range(0, n, self.batch_size):
                batch_idx = idx[start:start + self.batch_size]
                batch_grads = None
                batch_loss = 0.0

                for j in batch_idx:
                    x_seq = X[j]
                    y_true = y[j]
                    y_pred, cache = self._forward_sample(x_seq)
                    err = y_pred - y_true
                    batch_loss += err ** 2
                    dy = 2 * err / len(batch_idx)  # MSE gradient, averaged over batch

                    grads = self._backward_sample(cache, dy)
                    if batch_grads is None:
                        batch_grads = grads
                    else:
                        for k in grads:
                            batch_grads[k] += grads[k]

                self._adam_step(batch_grads)
                epoch_loss += batch_loss
                n_batches += 1

            epoch_loss /= n
            self.train_loss_history.append(float(epoch_loss))

            if X_val is not None and len(X_val) > 0:
                val_pred = self.predict(X_val)
                val_loss = float(np.mean((val_pred - y_val) ** 2))
                self.val_loss_history.append(val_loss)

                if val_loss < best_val - 1e-8:
                    best_val = val_loss
                    best_weights = self._snapshot()
                    epochs_no_improve = 0
                else:
                    epochs_no_improve += 1
                    if epochs_no_improve >= self.patience:
                        logger.info(f"LSTM early stopping at epoch {epoch+1} (best val_loss={best_val:.6f})")
                        break

        if best_weights is not None:
            self._restore(best_weights)

        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        preds = np.zeros(len(X))
        for j in range(len(X)):
            y_pred, _ = self._forward_sample(X[j])
            preds[j] = y_pred
        return preds

    def predict_one(self, x_seq: np.ndarray) -> float:
        y_pred, _ = self._forward_sample(x_seq)
        return y_pred

    def _snapshot(self):
        return {name: getattr(self, name).copy() for name in ["Wz", "bz", "Wy", "by"]}

    def _restore(self, snap: dict):
        for name, val in snap.items():
            setattr(self, name, val)
