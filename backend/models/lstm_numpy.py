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

import logging

import numpy as np

logger = logging.getLogger(__name__)


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -60, 60)))


class NumpyLSTM:
    """Single-layer LSTM -> Dense(1) regressor, trained with BPTT + Adam.

    Interface:
        model = NumpyLSTM(input_size=1, hidden_size=32)
        model.fit(X, y)          # X: (N, T, input_size), y: (N,)
        model.predict(X)         # -> (N,)
        model.predict_one(x_seq) # -> float for a single (T, input_size) sequence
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
        self.bz[H : 2 * H] = 1.0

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
    # Forward pass for a batch (N, T, D) -> caches all gate values
    # ------------------------------------------------------------------ #
    def _forward(self, X: np.ndarray):
        N, T, _ = X.shape
        H = self.hidden_size
        h, c = np.zeros((N, H)), np.zeros((N, H))
        steps = []
        for t in range(T):
            z = np.concatenate([h, X[:, t]], axis=1)
            gates = z @ self.Wz.T + self.bz
            i, f, o = np.split(_sigmoid(gates[:, : 3 * H]), 3, axis=1)
            g = np.tanh(gates[:, 3 * H :])
            c_prev, c = c, f * c + i * g
            tanh_c = np.tanh(c)
            h = o * tanh_c
            steps.append((z, i, f, o, g, c_prev, tanh_c))
        return h @ self.Wy[0] + self.by[0], h, steps

    # ------------------------------------------------------------------ #
    # Backward pass (BPTT) for a batch -> gradients summed over samples
    # ------------------------------------------------------------------ #
    def _backward(self, h: np.ndarray, steps: list, dy: np.ndarray):
        grads = {
            "Wz": np.zeros_like(self.Wz),
            "bz": np.zeros_like(self.bz),
            "Wy": (dy @ h)[None, :],
            "by": np.array([dy.sum()]),
        }
        dh = dy[:, None] * self.Wy  # gradient flowing into h_T from the output layer
        dc = np.zeros_like(h)
        for z, i, f, o, g, c_prev, tanh_c in reversed(steps):
            dc = dc + dh * o * (1 - tanh_c**2)
            dgates = np.concatenate(
                [
                    dc * g * i * (1 - i),
                    dc * c_prev * f * (1 - f),
                    dh * tanh_c * o * (1 - o),
                    dc * i * (1 - g**2),
                ],
                axis=1,
            )
            grads["Wz"] += dgates.T @ z
            grads["bz"] += dgates.sum(axis=0)
            dh = (dgates @ self.Wz)[:, : self.hidden_size]
            dc = dc * f
        return grads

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
            self._v[name] = beta2 * self._v[name] + (1 - beta2) * (g**2)
            m_hat = self._m[name] / (1 - beta1**self._t)
            v_hat = self._v[name] / (1 - beta2**self._t)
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

            for start in range(0, n, self.batch_size):
                batch_idx = idx[start : start + self.batch_size]
                y_pred, h, steps = self._forward(X[batch_idx])
                err = y_pred - y[batch_idx]
                epoch_loss += float(err @ err)
                # MSE gradient, averaged over the batch
                self._adam_step(self._backward(h, steps, 2 * err / len(batch_idx)))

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
                        logger.info(
                            f"LSTM early stopping at epoch {epoch + 1} (best val_loss={best_val:.6f})"
                        )
                        break

        if best_weights is not None:
            self._restore(best_weights)

        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        return self._forward(X)[0]

    def predict_one(self, x_seq: np.ndarray) -> float:
        return float(self._forward(x_seq[None])[0][0])

    def _snapshot(self):
        return {name: getattr(self, name).copy() for name in ["Wz", "bz", "Wy", "by"]}

    def _restore(self, snap: dict):
        for name, val in snap.items():
            setattr(self, name, val)
