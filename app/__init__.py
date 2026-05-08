"""Flask application factory for the Digital OEE Tool."""
import logging

from flask import Flask

from .config import Config
from .database import init_db
from .routes import bp as main_bp


def create_app(config_class: type = Config) -> Flask:
    app = Flask(__name__)
    app.config.from_object(config_class)

    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        )

    init_db()
    app.register_blueprint(main_bp)
    return app
